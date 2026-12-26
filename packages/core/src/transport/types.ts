export type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export interface HttpRequest {
  method: HttpMethod;
  url: string;
  headers: Readonly<Record<string, string>>;
  body?: string | Uint8Array | ArrayBuffer | FormData;
  timeoutMs: number;
  signal?: AbortSignal;
  responseType?: "json" | "text" | "bytes";
  credentials?: "include" | "omit";
}

export interface HttpResponse<T = unknown> {
  status: number;
  headers: Readonly<Record<string, string>>;
  data: T;
  url: string;
}

export interface HttpTransport {
  send<T = unknown>(request: HttpRequest): Promise<HttpResponse<T>>;
  dispose?(): Promise<void>;
  /**
   * When true the transport owns the session cookie jar and the client must not
   * inject Cookie headers itself. The cookie adapter is then only used for
   * capability checks and cleanup.
   */
  readonly managesCookies?: boolean;
}

export type TransportFailureKind = "network" | "timeout" | "aborted" | "tls" | "serialization" | "unsupported";

export class TransportError extends Error {
  readonly kind: TransportFailureKind;
  readonly cause?: unknown;
  constructor(kind: TransportFailureKind, message: string, cause?: unknown) {
    super(message);
    this.name = "TransportError";
    this.kind = kind;
    if (cause !== undefined) this.cause = cause;
  }
}

export interface CookieStore {
  getForUrl(url: string): Promise<string | undefined>;
  setFromResponse(url: string, setCookieHeaders: readonly string[]): Promise<void>;
  clearForUrl(url: string): Promise<void>;
  hasSession(url: string): Promise<boolean>;
  getCapabilities(): Promise<{
    persistent: boolean;
    readable: boolean;
    supportsMultipleDomains: boolean;
  }>;
}

export interface CredentialStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  clearNamespace(namespace: string): Promise<void>;
}
