import { DefaultAuthManager, type AuthBackend } from "../auth/auth-manager.js";
import type { AuthManager, LoginCredentials, SessionState } from "../auth/types.js";
import { DefaultCatalogClient, type CatalogClient } from "../catalog/catalog-client.js";
import type { FourDConfig, ResolvedFourDConfig } from "../config.js";
import {
  DefaultContextManager,
  type ContextManager,
  type FourDAppContext,
} from "../context/context-manager.js";
import { DefaultDataClass } from "../datastore/data-class.js";
import {
  FourDError,
  redactHeaders,
  redactSecrets,
  type FourDErrorKind,
  type Logger,
} from "../errors/four-d-error.js";
import { DefaultFunctionInvoker } from "../functions/function-invoker.js";
import { DefaultMediaClient } from "../media/media.js";
import { createFetchTransport } from "../transport/fetch-transport.js";
import {
  TransportError,
  type HttpResponse,
  type HttpMethod,
  type HttpTransport,
} from "../transport/types.js";
import type { DataClass, FunctionInvoker, MediaClient } from "../types.js";
import { RestUriBuilder } from "../uri/rest-uri-builder.js";
import type { CoreRequester, RequestOptions } from "./requester.js";

const FORBIDDEN_HEADERS = new Set([
  "cookie",
  "host",
  "content-length",
  "authorization",
  "set-cookie",
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function positiveInt(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value <= 0) {
    throw new FourDError("validation", `${name} must be a positive integer`);
  }
  return value;
}

function extractServerError(data: unknown): {
  code?: string | number;
  message?: string;
  statusText?: string;
  raw: unknown;
} {
  if (!isObject(data)) return { raw: data };
  const out: { code?: string | number; message?: string; statusText?: string; raw: unknown } = { raw: data };
  const errorValue = data.__ERROR ?? data.error ?? data.errors;
  if (Array.isArray(errorValue)) {
    const first = errorValue.find(isObject);
    if (first) {
      if (typeof first.code === "string" || typeof first.code === "number") out.code = first.code;
      else if (typeof first.errCode === "string" || typeof first.errCode === "number") {
        out.code = first.errCode;
      }
      if (typeof first.message === "string") out.message = first.message;
      else if (typeof first.msg === "string") out.message = first.msg;
    }
  } else if (isObject(errorValue)) {
    if (typeof errorValue.code === "string" || typeof errorValue.code === "number") out.code = errorValue.code;
    else if (typeof errorValue.errCode === "string" || typeof errorValue.errCode === "number") {
      out.code = errorValue.errCode;
    }
    if (typeof errorValue.message === "string") out.message = errorValue.message;
  } else if (typeof errorValue === "string") {
    out.message = errorValue;
  }
  if (isObject(data.__STATUS)) {
    const status = data.__STATUS;
    if (typeof status.message === "string") out.message = status.message;
    else if (typeof status.error === "string") out.message = status.error;
    if (typeof status.statusText === "string") out.statusText = status.statusText;
    if (out.code === undefined && (typeof status.code === "string" || typeof status.code === "number")) {
      out.code = status.code;
    }
  }
  if (out.message === undefined && typeof data.message === "string") out.message = data.message;
  return out;
}

function isPermissionDenied(message: string | undefined, code?: string | number): boolean {
  // 4D uses HTTP 401 both for a missing session and for role/field permission
  // failures. These stable REST/dbmg codes identify the latter so the SDK does
  // not try to re-authenticate an already-valid session.
  if (code !== undefined && ["1559", "1608"].includes(String(code))) return true;
  if (!message) return false;
  return /permission|not allowed|access denied|権限がありません/i.test(message);
}

function isStampConflict(message: string | undefined, code?: string | number): boolean {
  // 4D reports a stale optimistic lock as HTTP 400 with dbmg error 1263 and
  // may localise the human-readable message. Prefer the stable error code.
  if (code !== undefined && String(code) === "1263") return true;
  if (!message) return false;
  return /stamp|conflict|modified by another|concurrent/i.test(message);
}

export class FourDClient implements CoreRequester {
  readonly config: FourDConfig;
  readonly resolved: ResolvedFourDConfig;
  readonly uri: RestUriBuilder;
  readonly context: ContextManager;
  readonly catalog: CatalogClient;
  readonly functions: FunctionInvoker;
  readonly media: MediaClient;
  readonly session: AuthManager;
  readonly transport: HttpTransport;
  readonly logger?: Logger;

  private readonly dataClasses = new Map<string, DataClass<Record<string, unknown>>>();
  private initializePromise: Promise<SessionState> | null = null;

  constructor(config: FourDConfig) {
    if (!config || typeof config !== "object") {
      throw new FourDError("validation", "FourDConfig is required");
    }
    if (!config.applicationId || typeof config.applicationId !== "string") {
      throw new FourDError("validation", "applicationId is required");
    }
    if (!config.transport) {
      throw new FourDError("validation", "transport is required");
    }
    if (!config.auth) {
      throw new FourDError("validation", "auth mode is required");
    }
    this.config = config;
    this.logger = config.logger;

    const maxPageSize = positiveInt(config.maxPageSize, 500, "maxPageSize");
    const defaultPageSize = positiveInt(config.defaultPageSize, 50, "defaultPageSize");
    if (defaultPageSize > maxPageSize) {
      throw new FourDError("validation", "defaultPageSize must not exceed maxPageSize");
    }
    const requestTimeoutMs = positiveInt(config.requestTimeoutMs, 30_000, "requestTimeoutMs");
    const connectTimeoutMs = positiveInt(config.connectTimeoutMs, 15_000, "connectTimeoutMs");
    const allowInsecureHttp = config.allowInsecureHttp ?? false;

    this.uri = new RestUriBuilder(config.baseUrl, config.restPath, { allowInsecureHttp });
    const serverId = config.serverId ?? this.uri.baseUrl;
    const restPath = this.uri.restPath || "/rest";
    this.resolved = {
      baseUrl: this.uri.baseUrl,
      restPath,
      applicationId: config.applicationId,
      serverId,
      requestTimeoutMs,
      connectTimeoutMs,
      defaultPageSize,
      maxPageSize,
      allowInsecureHttp,
    };
    this.transport = config.transport;

    this.context = new DefaultContextManager({
      applicationId: config.applicationId,
      serverId,
      store: config.contextStore,
    });

    this.media = new DefaultMediaClient(this);
    this.functions = new DefaultFunctionInvoker(this);
    this.catalog = new DefaultCatalogClient(this);
    this.session = new DefaultAuthManager({
      backend: this.createAuthBackend(),
      credentialProvider: config.credentials,
      onStateChange: config.onSessionStateChange,
      onUnauthorized: config.onUnauthorized,
    });

    this.session.subscribe((state) => {
      if (state.status === "authenticated" && state.userId) {
        void this.context
          .setUser({
            id: state.userId,
            username: state.username,
            privilege: state.privilege,
          })
          .catch(() => undefined);
      } else if (state.status === "signed-out") {
        void this.context.clearUser().catch(() => undefined);
      }
    });
  }

  get configuration() {
    return {
      applicationId: this.resolved.applicationId,
      defaultPageSize: this.resolved.defaultPageSize,
      maxPageSize: this.resolved.maxPageSize,
      requestTimeoutMs: this.resolved.requestTimeoutMs,
    };
  }

  dataClass<T extends object = Record<string, unknown>>(name: string): DataClass<T> {
    if (!name || typeof name !== "string") {
      throw new FourDError("validation", "DataClass name is required");
    }
    const existing = this.dataClasses.get(name);
    if (existing) return existing as unknown as DataClass<T>;
    const created = new DefaultDataClass<Record<string, unknown>>(name, this);
    this.dataClasses.set(name, created);
    return created as unknown as DataClass<T>;
  }

  assertFunctionAllowed(functionName: string): void {
    const allowlist = this.config.functionAllowlist;
    if (allowlist && !allowlist.includes(functionName)) {
      throw new FourDError("authorization", `Function "${functionName}" is not in the application allowlist`, {
        details: { operation: `function:${functionName}` },
      });
    }
  }

  /**
   * Idempotent startup: restore context and attempt to restore an existing
   * server session only when the cookie store can prove a cookie is present.
   */
  initialize(): Promise<SessionState> {
    if (!this.initializePromise) {
      this.initializePromise = (async () => {
        await this.context.load?.();
        return this.session.restore();
      })();
    }
    return this.initializePromise;
  }

  async dispose(): Promise<void> {
    await this.transport.dispose?.();
  }

  private createAuthBackend(): AuthBackend {
    const client = this;
    return {
      serverId: this.resolved.serverId,
      mode: this.config.auth,
      async forceLogin(functionName: string, args: readonly unknown[]): Promise<HttpResponse> {
        const creds = args[0] as LoginCredentials | undefined;
        client.logger?.debug?.("Authenticating (force-login)", { functionName, user: creds?.username });
        return client.execute<unknown>(
          "POST",
          client.uri.catalogFunction(functionName),
          { body: args, operation: `auth.force-login:${functionName}` },
          false,
        );
      },
      async directoryLogin(headers: Record<string, string>): Promise<HttpResponse> {
        return client.execute<unknown>(
          "POST",
          client.uri.directoryLogin(),
          { headers, operation: "auth.directory-login", contentType: "application/json", body: undefined },
          false,
        );
      },
      async customLogin(authenticate, credentials, context) {
        const forwarded = client.forwardedContext(context);
        return authenticate({
          credentials,
          context: forwarded,
          request: async <T = unknown>(method: HttpMethod, path: string, options?: import("../auth/types.js").CustomAuthRequestOptions) => {
            const url = client.resolveCustomPath(path);
            return client.execute<T>(
              method,
              url,
              {
                headers: options?.headers,
                body: options?.body,
                timeoutMs: options?.timeoutMs,
                operation: "auth.custom",
              },
              false,
            );
          },
        });
      },
      async validateSession(): Promise<HttpResponse> {
        return client.execute<unknown>(
          "GET",
          client.uri.catalog(),
          { operation: "session.validate", skipReauth: true },
          false,
        );
      },
      async revokeSession(): Promise<void> {
        const logout = client.config.logout;
        if (!logout) return;
        if (logout.kind === "directory") {
          await client.execute<unknown>(
            "POST",
            client.uri.directoryLogout(),
            { operation: "session.revoke" },
            false,
          );
        } else {
          await client.execute<unknown>(
            "POST",
            client.uri.catalogFunction(logout.functionName),
            { body: [], operation: `session.revoke:${logout.functionName}` },
            false,
          );
        }
      },
      async hasSessionCookie(): Promise<boolean> {
        if (!client.config.cookieStore) return false;
        return client.config.cookieStore.hasSession(client.uri.baseUrl);
      },
      async clearSessionCookies(): Promise<void> {
        await client.config.cookieStore?.clearForUrl(client.uri.baseUrl);
      },
      async clearCredentials(): Promise<void> {
        await client.config.credentialStore?.clearNamespace(client.config.applicationId);
      },
    };
  }

  private forwardedContext(extra?: Record<string, unknown>): Record<string, unknown> {
    const context = this.context.current();
    const output: Record<string, unknown> = {};
    const fields = this.config.forwardedContextFields ?? [];
    for (const field of fields) {
      const value = (context as unknown as Record<string, unknown>)[field];
      if (value !== undefined) output[field] = value;
    }
    if (extra) Object.assign(output, extra);
    return output;
  }

  private resolveCustomPath(path: string): string {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(path) || path.startsWith("//")) {
      return this.uri.resolve(path);
    }
    if (path.startsWith("/")) return `${this.uri.baseUrl}${path}`;
    return `${this.uri.baseUrl}/${this.uri.restPath.replace(/^\//, "")}/${path}`.replace(/([^:])\/{2,}/g, "$1/");
  }

  async request<T = unknown>(
    method: HttpMethod,
    url: string,
    options: RequestOptions = {},
  ): Promise<HttpResponse<T>> {
    return this.execute<T>(method, url, options, true);
  }

  private async execute<T>(
    method: HttpMethod,
    url: string,
    options: RequestOptions,
    allowReauth: boolean,
  ): Promise<HttpResponse<T>> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (options.headers) {
      for (const [key, value] of Object.entries(options.headers)) {
        if (FORBIDDEN_HEADERS.has(key.toLowerCase())) {
          throw new FourDError("validation", `Header "${key}" is managed by the SDK and cannot be overridden`, {
            details: { operation: options.operation },
          });
        }
        headers[key] = value;
      }
    }

    let body: string | Uint8Array | ArrayBuffer | undefined;
    if (options.rawBody !== undefined) {
      body = options.rawBody;
      headers["content-type"] = options.contentType ?? "application/octet-stream";
    } else if (options.body !== undefined) {
      body = JSON.stringify(options.body);
      headers["content-type"] = options.contentType ?? "application/json";
    }

    const cookieStore = this.config.cookieStore;
    if (cookieStore && !this.transport.managesCookies) {
      try {
        const cookie = await cookieStore.getForUrl(url);
        if (cookie) headers.cookie = cookie;
      } catch {
        // A cookie read failure must not crash the request; the server will
        // respond with 401 if a session is actually required.
      }
    }

    const timeoutMs = options.timeoutMs ?? this.resolved.requestTimeoutMs;
    this.logger?.debug?.(`HTTP ${method}`, {
      url,
      headers: redactHeaders(headers),
      operation: options.operation,
    });

    let response: HttpResponse<unknown>;
    try {
      response = await this.transport.send<unknown>({
        method,
        url,
        headers,
        body,
        timeoutMs,
        signal: options.signal,
        responseType: options.responseType ?? "json",
        credentials: "include",
      });
    } catch (error) {
      throw this.mapTransportError(error, method, options.operation);
    }

    if (cookieStore) {
      const setCookie = response.headers["set-cookie"];
      if (setCookie) {
        const list = setCookie.split(/\n/).map((v) => v.trim()).filter(Boolean);
        if (list.length > 0) {
          try {
            await cookieStore.setFromResponse(url, list);
          } catch {
            // ignore cookie adapter failures after a response
          }
        }
      }
    }

    if (response.status >= 400) {
      const error = this.mapHttpError(response, method, options.operation);
      const retried = await this.handleUnauthorized(error, method, url, options, allowReauth);
      if (retried) return retried as HttpResponse<T>;
      throw error;
    }

    if (options.responseType === undefined || options.responseType === "json") {
      if (isObject(response.data) && response.data.__ERROR !== undefined) {
        const synth: HttpResponse<unknown> = { ...response, status: 400 };
        const error = this.mapHttpError(synth, method, options.operation);
        throw error;
      }
    }

    return response as HttpResponse<T>;
  }

  private async handleUnauthorized(
    error: FourDError,
    method: HttpMethod,
    url: string,
    options: RequestOptions,
    allowReauth: boolean,
  ): Promise<HttpResponse<unknown> | null> {
    if (error.kind !== "authentication" && error.kind !== "session-expired") return null;
    this.session.notifyUnauthorized?.(error);
    if (
      method === "GET" &&
      allowReauth &&
      !options.skipReauth &&
      this.config.credentials &&
      this.session.attemptReauthentication
    ) {
      const ok = await this.session.attemptReauthentication(this.forwardedContext());
      if (ok) {
        // Retry exactly once; the retry cannot trigger another re-auth.
        return this.execute<unknown>(method, url, { ...options, skipReauth: true }, false);
      }
    }
    return null;
  }

  private mapTransportError(error: unknown, method: HttpMethod, operation?: string): FourDError {
    if (error instanceof FourDError) return error;
    if (error instanceof TransportError) {
      let kind: FourDErrorKind;
      switch (error.kind) {
        case "timeout":
          kind = method === "GET" ? "timeout" : "unknown-outcome";
          break;
        case "network":
          kind = method === "GET" ? "network" : "unknown-outcome";
          break;
        case "tls":
          kind = "tls";
          break;
        case "aborted":
          kind = "aborted";
          break;
        case "serialization":
          kind = "serialization";
          break;
        case "unsupported":
          kind = "unsupported";
          break;
        default:
          kind = "unknown-outcome";
      }
      const message =
        kind === "unknown-outcome"
          ? `Write outcome is unknown after ${error.message}; it will not be retried automatically`
          : error.message;
      return new FourDError(kind, message, {
        cause: error.cause ?? error,
        details: { operation, retryable: kind === "timeout" || kind === "network" },
      });
    }
    return new FourDError("unknown-outcome", error instanceof Error ? error.message : String(error), {
      cause: error,
      details: { operation, retryable: false },
    });
  }

  private mapHttpError(
    response: HttpResponse<unknown>,
    method: HttpMethod,
    operation?: string,
  ): FourDError {
    const extracted = extractServerError(response.data);
    const message =
      extracted.message ??
      `HTTP ${response.status} from 4D server${operation ? ` during ${operation}` : ""}`;
    let kind: FourDErrorKind = "http";
    const status = response.status;
    if (status === 401) {
      const prior = this.session?.state().status;
      if (isPermissionDenied(extracted.message, extracted.code)) {
        kind = "authorization";
      } else {
        kind = prior === "authenticated" || prior === "expired" ? "session-expired" : "authentication";
      }
    } else if (status === 402) {
      kind = "license-limit";
    } else if (status === 403) {
      kind = "authorization";
    } else if (status === 404) {
      kind = "not-found";
    } else if (status === 409) {
      kind = "conflict";
    } else if (status === 400 || status === 422) {
      kind =
        isStampConflict(extracted.message, extracted.code) || isStampConflict(extracted.statusText)
          ? "conflict"
          : "validation";
      if (kind === "conflict") {
        // keep server message
      }
    } else if (status === 429) {
      kind = "http";
    }
    const requestIdValue =
      response.headers["x-request-id"] ?? response.headers["request-id"] ?? undefined;
    void method;
    const error = new FourDError(kind, message, {
      details: {
        status,
        serverCode: extracted.code,
        serverMessage: extracted.message,
        raw: redactSecrets(response.data),
        requestId: requestIdValue,
        retryable: status === 429 || status >= 500,
        operation,
      },
    });
    this.logger?.warn?.("4D request failed", {
      kind,
      status,
      operation,
      serverCode: extracted.code,
    });
    return error;
  }
}

export function createFourD(config: FourDConfig): FourDClient {
  return new FourDClient(config);
}

export { createFetchTransport };
