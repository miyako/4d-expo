import type { HttpResponse, HttpMethod } from "../transport/types.js";

export type SessionStatus =
  | "uninitialized"
  | "guest"
  | "authenticating"
  | "authenticated"
  | "expired"
  | "signing-out"
  | "signed-out"
  | "needs-authentication";

export interface SessionState {
  status: SessionStatus;
  serverId: string;
  userId?: string;
  username?: string;
  privilege?: string;
  authenticatedAt?: string;
  expiresAt?: string;
  lastValidatedAt?: string;
}

export interface LoginCredentials {
  username?: string;
  password?: string;
  [key: string]: unknown;
}

export interface CustomAuthRequestOptions {
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
}

export interface CustomAuthContext {
  credentials: LoginCredentials;
  context?: Record<string, unknown>;
  request<T = unknown>(
    method: HttpMethod,
    path: string,
    options?: CustomAuthRequestOptions,
  ): Promise<HttpResponse<T>>;
}

export interface CustomAuthResult {
  userId?: string;
  username?: string;
  privilege?: string;
  expiresAt?: string;
}

/** Custom authenticators own the request/response contract entirely. */
export type CustomAuthenticator = (auth: CustomAuthContext) => Promise<CustomAuthResult | void>;

export type AuthMode =
  | { kind: "force-login"; functionName?: "authentify" }
  | { kind: "directory"; usernameHeader?: string; passwordHeader?: string }
  | { kind: "custom"; authenticate: CustomAuthenticator }
  | { kind: "guest" };

/** Optional safe credential provider used for at most one automatic GET re-auth. */
export type CredentialProvider = (context?: Record<string, unknown>) => Promise<LoginCredentials | null>;

export interface AuthManager {
  state(): SessionState;
  subscribe(listener: (state: SessionState) => void): () => void;
  login(credentials: LoginCredentials, context?: Record<string, unknown>): Promise<SessionState>;
  restore(): Promise<SessionState>;
  validate(): Promise<SessionState>;
  logout(options?: { revokeServerSession?: boolean }): Promise<void>;
  /** Optional single-flight re-auth used once for idempotent GET requests. */
  attemptReauthentication?(context?: Record<string, unknown>): Promise<boolean>;
  /** Called by the request pipeline when a 401 is observed. */
  notifyUnauthorized?(error: import("../errors/four-d-error.js").FourDError): void;
}
