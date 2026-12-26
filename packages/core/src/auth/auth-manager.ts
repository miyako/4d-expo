import { FourDError, isFourDError } from "../errors/four-d-error.js";
import type { HttpResponse } from "../transport/types.js";
import type {
  AuthManager,
  AuthMode,
  CredentialProvider,
  CustomAuthResult,
  LoginCredentials,
  SessionState,
  SessionStatus,
} from "./types.js";

/** Backend operations the session manager needs from the client. */
export interface AuthBackend {
  serverId: string;
  mode: AuthMode;
  forceLogin(functionName: string, args: readonly unknown[]): Promise<HttpResponse>;
  directoryLogin(headers: Record<string, string>): Promise<HttpResponse>;
  customLogin(
    authenticate: NonNullable<Extract<AuthMode, { kind: "custom" }>["authenticate"]>,
    credentials: LoginCredentials,
    context?: Record<string, unknown>,
  ): Promise<CustomAuthResult | void>;
  validateSession(): Promise<HttpResponse>;
  revokeSession?(): Promise<void>;
  hasSessionCookie(): Promise<boolean>;
  clearSessionCookies(): Promise<void>;
  clearCredentials(): Promise<void>;
}

export interface AuthManagerOptions {
  backend: AuthBackend;
  credentialProvider?: CredentialProvider;
  onStateChange?: (state: SessionState) => void;
  onUnauthorized?: (error: FourDError) => void;
}

function extractIdentity(body: unknown): CustomAuthResult {
  if (!body || typeof body !== "object") return {};
  const root = body as Record<string, unknown>;
  const candidate =
    root.result && typeof root.result === "object"
      ? (root.result as Record<string, unknown>)
      : root;
  const out: CustomAuthResult = {};
  for (const key of ["userId", "username", "privilege", "expiresAt"] as const) {
    const value = candidate[key];
    if (typeof value === "string") out[key] = value;
  }
  return out;
}

export class DefaultAuthManager implements AuthManager {
  private status: SessionStatus = "uninitialized";
  private meta: Partial<SessionState> = {};
  private readonly listeners = new Set<(state: SessionState) => void>();
  private loginFlight: Promise<SessionState> | null = null;
  private validateFlight: Promise<SessionState> | null = null;
  private readonly backend: AuthBackend;
  private readonly credentialProvider?: CredentialProvider;
  private readonly onStateChange?: (state: SessionState) => void;
  private readonly onUnauthorized?: (error: FourDError) => void;
  private logoutFlight: Promise<void> | null = null;
  private restoreFlight: Promise<SessionState> | null = null;

  constructor(options: AuthManagerOptions) {
    this.backend = options.backend;
    this.credentialProvider = options.credentialProvider;
    this.onStateChange = options.onStateChange;
    this.onUnauthorized = options.onUnauthorized;
    if (options.backend.mode.kind === "guest") {
      this.status = "guest";
    }
  }

  state(): SessionState {
    return this.snapshot();
  }

  private snapshot(): SessionState {
    return {
      status: this.status,
      serverId: this.backend.serverId,
      ...this.meta,
    };
  }

  subscribe(listener: (state: SessionState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setState(status: SessionStatus, patch: Partial<SessionState> = {}): SessionState {
    this.status = status;
    this.meta = { ...this.meta, ...patch };
    const state = this.snapshot();
    for (const listener of [...this.listeners]) {
      try {
        listener(state);
      } catch {
        // Listener failures must not break session transitions.
      }
    }
    try {
      this.onStateChange?.(state);
    } catch {
      // ignore observer errors
    }
    return state;
  }

  private normalizeError(error: unknown): FourDError {
    if (isFourDError(error)) return error;
    return new FourDError("unknown-outcome", error instanceof Error ? error.message : String(error), {
      cause: error,
    });
  }

  private async performLogin(
    credentials: LoginCredentials,
    context?: Record<string, unknown>,
  ): Promise<SessionState> {
    const mode = this.backend.mode;
    if (mode.kind === "guest") {
      return this.setState("guest");
    }
    this.setState("authenticating");
    try {
      let identity: CustomAuthResult = {};
      if (mode.kind === "force-login") {
        const functionName = mode.functionName ?? "authentify";
        // Credentials and (when supplied) context form the function argument array.
        const args = context === undefined ? [credentials] : [credentials, context];
        const response = await this.backend.forceLogin(functionName, args);
        identity = extractIdentity(response.data);
      } else if (mode.kind === "directory") {
        if (typeof credentials.username !== "string" || typeof credentials.password !== "string") {
          throw new FourDError("validation", "Directory login requires username and password");
        }
        const usernameHeader = mode.usernameHeader ?? "username-4D";
        const passwordHeader = mode.passwordHeader ?? "password-4D";
        const headers: Record<string, string> = {
          [usernameHeader]: credentials.username,
          [passwordHeader]: credentials.password,
        };
        if (typeof credentials["sessionLength"] === "number") {
          headers["session-4D-length"] = String(credentials["sessionLength"]);
        }
        const response = await this.backend.directoryLogin(headers);
        identity = extractIdentity(response.data);
      } else {
        const result = await this.backend.customLogin(mode.authenticate, credentials, context);
        identity = result ?? {};
      }
      const now = new Date().toISOString();
      return this.setState("authenticated", {
        ...identity,
        authenticatedAt: now,
        lastValidatedAt: now,
      });
    } catch (error) {
      const normalized = this.normalizeError(error);
      this.setState("needs-authentication", {
        userId: undefined,
        username: undefined,
        privilege: undefined,
        authenticatedAt: undefined,
        expiresAt: undefined,
      });
      throw normalized;
    }
  }

  async login(credentials: LoginCredentials, context?: Record<string, unknown>): Promise<SessionState> {
    if (this.loginFlight) return this.loginFlight;
    const flight = this.performLogin(credentials, context).finally(() => {
      this.loginFlight = null;
    });
    this.loginFlight = flight;
    return flight;
  }

  async restore(): Promise<SessionState> {
    if (this.restoreFlight) return this.restoreFlight;
    const flight = this.performRestore().finally(() => {
      this.restoreFlight = null;
    });
    this.restoreFlight = flight;
    return flight;
  }

  private async performRestore(): Promise<SessionState> {
    if (this.backend.mode.kind === "guest") {
      return this.setState("guest");
    }
    if (this.backend.mode.kind === "custom") {
      // A custom authenticator supplies its own restore semantics; without a
      // verifiable cookie the SDK reports needs-authentication.
    }
    let hasCookie = false;
    try {
      hasCookie = await this.backend.hasSessionCookie();
    } catch {
      hasCookie = false;
    }
    if (!hasCookie) {
      return this.setState("needs-authentication");
    }
    try {
      await this.backend.validateSession();
      const now = new Date().toISOString();
      return this.setState("authenticated", { lastValidatedAt: now });
    } catch (error) {
      const normalized = this.normalizeError(error);
      if (normalized.kind === "authentication" || normalized.kind === "session-expired") {
        await this.safeClearCookies();
        return this.setState("needs-authentication");
      }
      // Network/TLS failures must not destroy a possibly valid session.
      return this.setState("needs-authentication");
    }
  }

  async validate(): Promise<SessionState> {
    if (this.validateFlight) return this.validateFlight;
    const flight = this.performValidate().finally(() => {
      this.validateFlight = null;
    });
    this.validateFlight = flight;
    return flight;
  }

  private async performValidate(): Promise<SessionState> {
    try {
      await this.backend.validateSession();
      const now = new Date().toISOString();
      return this.setState(this.status === "guest" ? "guest" : "authenticated", {
        lastValidatedAt: now,
      });
    } catch (error) {
      const normalized = this.normalizeError(error);
      if (normalized.kind === "authentication" || normalized.kind === "session-expired") {
        return this.markExpired(normalized);
      }
      throw normalized;
    }
  }

  /** Called by the client when a request receives 401. */
  notifyUnauthorized(error: FourDError): void {
    this.markExpired(error);
  }

  private markExpired(error: FourDError): SessionState {
    const state = this.setState("expired", {
      userId: undefined,
      username: undefined,
      privilege: undefined,
    });
    try {
      this.onUnauthorized?.(error);
    } catch {
      // ignore
    }
    return state;
  }

  async attemptReauthentication(context?: Record<string, unknown>): Promise<boolean> {
    if (!this.credentialProvider) return false;
    if (this.loginFlight) {
      try {
        await this.loginFlight;
        return this.status === "authenticated";
      } catch {
        return false;
      }
    }
    let credentials: LoginCredentials | null = null;
    try {
      credentials = await this.credentialProvider(context);
    } catch {
      return false;
    }
    if (!credentials) return false;
    try {
      await this.login(credentials, context);
      return true;
    } catch {
      return false;
    }
  }

  async logout(options: { revokeServerSession?: boolean } = {}): Promise<void> {
    if (this.logoutFlight) return this.logoutFlight;
    const flight = this.performLogout(options).finally(() => {
      this.logoutFlight = null;
    });
    this.logoutFlight = flight;
    return flight;
  }

  private async performLogout(options: { revokeServerSession?: boolean }): Promise<void> {
    this.setState("signing-out");
    if (options.revokeServerSession && this.backend.revokeSession) {
      try {
        await this.backend.revokeSession();
      } catch {
        // Local logout must succeed even when the server cannot be reached.
      }
    }
    await this.safeClearCookies();
    try {
      await this.backend.clearCredentials();
    } catch {
      // best effort
    }
    this.meta = {};
    this.setState("signed-out");
  }

  private async safeClearCookies(): Promise<void> {
    try {
      await this.backend.clearSessionCookies();
    } catch {
      // best effort
    }
  }
}
