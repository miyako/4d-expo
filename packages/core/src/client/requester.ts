import type { Logger } from "../errors/four-d-error.js";
import type { HttpMethod, HttpResponse } from "../transport/types.js";
import type { RestUriBuilder } from "../uri/rest-uri-builder.js";
import type { AuthManager } from "../auth/types.js";
import type { ContextManager } from "../context/context-manager.js";
import type { MediaClient } from "../types.js";

export interface RequestOptions {
  headers?: Record<string, string>;
  /** JSON-serializable body. */
  body?: unknown;
  /** Pre-serialized / binary body; takes precedence over `body`. */
  rawBody?: Uint8Array | ArrayBuffer | string;
  timeoutMs?: number;
  signal?: AbortSignal;
  responseType?: "json" | "text" | "bytes";
  contentType?: string;
  /** Skip the single automatic GET re-authentication attempt. */
  skipReauth?: boolean;
  /** Human-readable operation label for diagnostics. */
  operation?: string;
  /** Allow POST functions to go through the function allowlist. */
  checkAllowlist?: string;
}

export interface CoreRequester {
  readonly uri: RestUriBuilder;
  readonly session: AuthManager;
  readonly context: ContextManager;
  readonly media: MediaClient;
  readonly logger?: Logger;
  readonly configuration: {
    applicationId: string;
    defaultPageSize: number;
    maxPageSize: number;
    requestTimeoutMs: number;
  };
  request<T = unknown>(
    method: HttpMethod,
    url: string,
    options?: RequestOptions,
  ): Promise<HttpResponse<T>>;
  assertFunctionAllowed(functionName: string): void;
}
