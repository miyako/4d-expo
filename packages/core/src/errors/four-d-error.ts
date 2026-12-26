export type FourDErrorKind =
  | "network"
  | "timeout"
  | "aborted"
  | "tls"
  | "http"
  | "authentication"
  | "authorization"
  | "session-expired"
  | "license-limit"
  | "not-found"
  | "validation"
  | "conflict"
  | "protocol"
  | "serialization"
  | "unsupported"
  | "unknown-outcome";

export interface FourDErrorDetails {
  status?: number;
  serverCode?: string | number;
  serverMessage?: string;
  raw?: unknown;
  requestId?: string;
  retryable: boolean;
  operation?: string;
}

export interface FourDErrorInit {
  cause?: unknown;
  details?: Partial<Omit<FourDErrorDetails, "retryable">> & { retryable?: boolean };
}

const SECRET_KEYS = /^(password|passwd|pwd|pass|token|accesstoken|refreshtoken|sessionid|sessiontoken|cookie|set-cookie|authorization|x-4d-session|jsessionid|username-4d|password-4d|hashed-password-4d)$/i;

/**
 * Deep-clone a value while redacting secrets. Returns a JSON-safe value so it
 * can be logged or serialized without leaking credentials or session cookies.
 */
export function redactSecrets(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return value;
  if (typeof value !== "object") return value;
  if (depth > 12) return "[truncated]";
  if (seen.has(value as object)) return "[circular]";
  seen.add(value as object);
  if (Array.isArray(value)) {
    return value.map((v) => redactSecrets(v, depth + 1, seen));
  }
  if (value instanceof Uint8Array || value instanceof ArrayBuffer) {
    return `[binary ${(value as Uint8Array).byteLength ?? (value as ArrayBuffer).byteLength} bytes]`;
  }
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEYS.test(key)) {
      out[key] = "[redacted]";
    } else if (typeof v === "string" && /^(bearer\s+|basic\s+)/i.test(v)) {
      out[key] = "[redacted]";
    } else {
      out[key] = redactSecrets(v, depth + 1, seen);
    }
  }
  return out;
}

export function redactHeaders(headers: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (SECRET_KEYS.test(key) || /^cookie$/i.test(key)) {
      out[key] = "[redacted]";
    } else if (/^(authorization)$/i.test(key)) {
      out[key] = "[redacted]";
    } else {
      out[key] = value;
    }
  }
  return out;
}

export class FourDError extends Error {
  readonly kind: FourDErrorKind;
  readonly details: FourDErrorDetails;
  readonly cause?: unknown;

  constructor(kind: FourDErrorKind, message: string, init: FourDErrorInit = {}) {
    super(message);
    this.name = "FourDError";
    this.kind = kind;
    const { retryable, ...rest } = init.details ?? {};
    this.details = {
      ...rest,
      retryable: retryable ?? (kind === "network" || kind === "timeout"),
    };
    if ("cause" in init) this.cause = init.cause;
  }

  /** Safe to serialize: secrets inside raw payloads are redacted. */
  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      kind: this.kind,
      message: this.message,
      details: {
        ...this.details,
        raw: redactSecrets(this.details.raw),
      },
    };
  }
}

export function isFourDError(value: unknown): value is FourDError {
  return value instanceof FourDError;
}

export interface SerializedFourDError {
  kind: FourDErrorKind;
  message: string;
  status?: number;
  serverCode?: string | number;
  serverMessage?: string;
  raw?: unknown;
  retryable: boolean;
  operation?: string;
}

export function serializeFourDError(error: FourDError): SerializedFourDError {
  return {
    kind: error.kind,
    message: error.message,
    status: error.details.status,
    serverCode: error.details.serverCode,
    serverMessage: error.details.serverMessage,
    raw: redactSecrets(error.details.raw),
    retryable: error.details.retryable,
    operation: error.details.operation,
  };
}

export function deserializeFourDError(value: SerializedFourDError): FourDError {
  return new FourDError(value.kind, value.message, {
    details: {
      status: value.status,
      serverCode: value.serverCode,
      serverMessage: value.serverMessage,
      raw: value.raw,
      retryable: value.retryable,
      operation: value.operation,
    },
  });
}

export interface Logger {
  debug?(message: string, meta?: unknown): void;
  info?(message: string, meta?: unknown): void;
  warn?(message: string, meta?: unknown): void;
  error?(message: string, meta?: unknown): void;
}
