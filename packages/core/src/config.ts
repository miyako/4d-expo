import type {
  AuthMode,
  CredentialProvider,
  SessionState,
} from "./auth/types.js";
import type { ContextStore } from "./context/context-manager.js";
import type { FourDError, Logger } from "./errors/four-d-error.js";
import type { CookieStore, CredentialStore, HttpTransport } from "./transport/types.js";

export interface FourDConfig {
  /** Origin or reverse-proxy base URL. */
  baseUrl: string;
  /** Default "/rest". */
  restPath?: string;
  /** Stable local namespace, not a secret. */
  applicationId: string;
  /** Stable deployment identity; defaults to the normalized base URL. */
  serverId?: string;
  auth: AuthMode;
  transport: HttpTransport;
  cookieStore?: CookieStore;
  credentialStore?: CredentialStore;
  contextStore?: ContextStore;
  requestTimeoutMs?: number;
  connectTimeoutMs?: number;
  defaultPageSize?: number;
  maxPageSize?: number;
  onSessionStateChange?: (state: SessionState) => void;
  onUnauthorized?: (error: FourDError) => void;
  logger?: Logger;
  /** Explicit development override allowing plain HTTP. */
  allowInsecureHttp?: boolean;
  /** Optional credential provider for at most one automatic GET re-auth. */
  credentials?: CredentialProvider;
  /** Optional application-level function allowlist. */
  functionAllowlist?: readonly string[];
  /** Optional verified volatile session endpoint(s). */
  logout?: { kind: "directory" } | { kind: "function"; functionName: string };
  /** Explicit context fields allowed to be sent to the server with custom auth. */
  forwardedContextFields?: readonly string[];
}

export interface ResolvedFourDConfig {
  baseUrl: string;
  restPath: string;
  applicationId: string;
  serverId: string;
  requestTimeoutMs: number;
  connectTimeoutMs: number;
  defaultPageSize: number;
  maxPageSize: number;
  allowInsecureHttp: boolean;
}
