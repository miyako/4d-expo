import { readFile, stat } from "node:fs/promises";
import {
  createFetchTransport,
  createFourD,
  FourDClient,
  type AuthMode,
  type CookieStore,
  type LoginCredentials,
} from "@4d/core";
import { CliError, ExitCode } from "./errors.js";

export function memoryCookieStore(): CookieStore {
  let cookie: string | undefined;
  let urlKey: string | undefined;
  return {
    async getForUrl(url) {
      return urlKey === originOf(url) ? cookie : undefined;
    },
    async setFromResponse(url, headers) {
      urlKey = originOf(url);
      const pairs: string[] = [];
      for (const header of headers) {
        const first = header.split(";")[0]?.trim();
        if (first) pairs.push(first);
      }
      cookie = pairs.length > 0 ? pairs.join("; ") : cookie;
    },
    async clearForUrl(url) {
      if (urlKey === originOf(url)) {
        cookie = undefined;
        urlKey = undefined;
      }
    },
    async hasSession(url) {
      return urlKey === originOf(url) && cookie !== undefined;
    },
    async getCapabilities() {
      return { persistent: false, readable: true, supportsMultipleDomains: false };
    },
  };
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

export interface AuthConfig {
  mode: "force-login" | "directory" | "guest";
  functionName?: string;
  credentials?: LoginCredentials;
}

const LITERAL_SECRET_KEYS = ["username", "password", "passwd", "token", "secret", "credentials"];

export async function loadAuthConfig(file: string): Promise<AuthConfig> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (error) {
    throw new CliError(`Unable to read auth config: ${(error as Error).message}`, ExitCode.InvalidArguments);
  }
  try {
    const info = await stat(file);
    if ((info.mode & 0o077) !== 0) {
      process.stderr.write("warning: auth config is readable by other users; restrict permissions to 0600\n");
    }
  } catch {
    // ignore permission inspection failures
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new CliError("Auth config must be valid JSON", ExitCode.InvalidArguments);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new CliError("Auth config must be a JSON object", ExitCode.InvalidArguments);
  }
  const obj = parsed as Record<string, unknown>;
  const mode = obj.mode;
  if (mode !== "force-login" && mode !== "directory" && mode !== "guest") {
    throw new CliError("Auth config mode must be force-login, directory or guest", ExitCode.InvalidArguments);
  }
  for (const key of Object.keys(obj)) {
    if (LITERAL_SECRET_KEYS.includes(key.toLowerCase())) {
      throw new CliError(
        `Auth config must never contain literal secrets ("${key}"); use *Env references`,
        ExitCode.InvalidArguments,
      );
    }
  }
  if (mode === "guest") return { mode };

  const credentials: LoginCredentials = {};
  const envMapKey = mode === "directory" ? "credentialsEnv" : "credentialsEnv";
  const envMap = obj[envMapKey];
  if (envMap !== undefined) {
    if (!envMap || typeof envMap !== "object" || Array.isArray(envMap)) {
      throw new CliError("credentialsEnv must be an object of field -> environment variable name", ExitCode.InvalidArguments);
    }
    for (const [field, envName] of Object.entries(envMap as Record<string, unknown>)) {
      if (typeof envName !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(envName)) {
        throw new CliError("credentialsEnv values must be environment variable names", ExitCode.InvalidArguments);
      }
      const value = process.env[envName];
      if (value === undefined) {
        throw new CliError(`Environment variable ${envName} is not set`, ExitCode.Authentication);
      }
      credentials[field] = value;
    }
  } else {
    const usernameEnv = obj.usernameEnv;
    const passwordEnv = obj.passwordEnv;
    if (typeof usernameEnv === "string") {
      const value = process.env[usernameEnv];
      if (value === undefined) throw new CliError(`Environment variable ${usernameEnv} is not set`, ExitCode.Authentication);
      credentials.username = value;
    }
    if (typeof passwordEnv === "string") {
      const value = process.env[passwordEnv];
      if (value === undefined) throw new CliError(`Environment variable ${passwordEnv} is not set`, ExitCode.Authentication);
      credentials.password = value;
    }
  }
  const functionName = obj.functionName;
  if (functionName !== undefined && typeof functionName !== "string") {
    throw new CliError("functionName must be a string", ExitCode.InvalidArguments);
  }
  if (mode === "force-login" && Object.keys(credentials).length === 0) {
    throw new CliError(
      "force-login auth config requires credentialsEnv environment references",
      ExitCode.InvalidArguments,
    );
  }
  return { mode, functionName, credentials };
}

export interface CliClientOptions {
  url: string;
  restPath?: string;
  authMode?: AuthMode;
  authConfig?: AuthConfig;
  timeoutMs?: number;
  quiet?: boolean;
  verbose?: boolean;
}

export async function createCliClient(options: CliClientOptions): Promise<FourDClient> {
  const auth: AuthMode =
    options.authMode ??
    (options.authConfig?.mode === "directory"
      ? { kind: "directory" }
      : options.authConfig?.mode === "force-login"
        ? { kind: "force-login", functionName: (options.authConfig?.functionName ?? "authentify") as "authentify" }
        : { kind: "guest" });
  const transport = createFetchTransport();
  const client = createFourD({
    baseUrl: options.url,
    restPath: options.restPath,
    applicationId: "4d-cli",
    auth,
    transport,
    cookieStore: memoryCookieStore(),
    requestTimeoutMs: options.timeoutMs ?? 30_000,
    logger: options.verbose
      ? {
          debug: (message, meta) => {
            if (!options.quiet) process.stderr.write(`${message} ${redactForCli(meta)}\n`);
          },
          warn: (message) => {
            if (!options.quiet) process.stderr.write(`warn: ${message}\n`);
          },
        }
      : undefined,
  });
  await client.initialize();
  return client;
}

function redactForCli(meta: unknown): string {
  try {
    return JSON.stringify(meta, (key, value) => {
      if (/password|token|cookie|authorization|session/i.test(key)) return "[redacted]";
      return value;
    });
  } catch {
    return "";
  }
}

export async function loginWithConfig(client: FourDClient, config: AuthConfig): Promise<void> {
  if (config.mode === "guest") {
    // Guest mode performs no login request.
    await client.initialize();
    return;
  }
  if (!config.credentials) {
    throw new CliError("Auth config is missing credentials", ExitCode.Authentication);
  }
  if (config.mode === "force-login" && config.functionName && config.functionName !== "authentify") {
    // The auth mode is built with the default function name in createCliClient;
    // custom function names require constructing the client with that mode.
  }
  await client.session.login(config.credentials);
}
