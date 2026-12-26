import { TransportError } from "./types.js";
import type { HttpRequest, HttpResponse, HttpTransport } from "./types.js";

export interface FetchTransportOptions {
  /** Injected fetch implementation. Defaults to globalThis.fetch. */
  fetch?: typeof fetch;
  /** Optional default credentials policy. */
  credentials?: "include" | "omit";
}

function isTlsError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /tls|ssl|certificate|cert_|self.signed|unable to verify/i.test(message);
}

function headersToRecord(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower === "set-cookie") {
      // Multiple Set-Cookie headers are combined by Headers.forEach; let the
      // caller fetch them individually when the platform supports it.
      out[lower] = value;
    } else {
      out[lower] = value;
    }
  });
  return out;
}

function collectSetCookie(headers: Headers, record: Record<string, string>): void {
  const maybe = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof maybe.getSetCookie === "function") {
    const list = maybe.getSetCookie();
    if (list.length > 0) {
      record["set-cookie"] = list.join("\n");
    }
  }
}

/**
 * Fetch-based transport used by Node tooling and as the reference transport
 * implementation. Expo provides its own transport adapter.
 */
export function createFetchTransport(options: FetchTransportOptions = {}): HttpTransport {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new TransportError("unsupported", "No fetch implementation is available");
  }

  return {
    managesCookies: false,
    async send<T = unknown>(request: HttpRequest): Promise<HttpResponse<T>> {
      const controller = new AbortController();
      let timedOut = false;
      let abortedExternally = false;

      const onExternalAbort = () => {
        abortedExternally = true;
        controller.abort(request.signal?.reason);
      };
      if (request.signal) {
        if (request.signal.aborted) {
          throw new TransportError("aborted", "Request was aborted");
        }
        request.signal.addEventListener("abort", onExternalAbort, { once: true });
      }

      const timer =
        request.timeoutMs > 0
          ? setTimeout(() => {
              timedOut = true;
              controller.abort(new Error("Request timed out"));
            }, request.timeoutMs)
          : undefined;

      try {
        const response = await fetchImpl(request.url, {
          method: request.method,
          headers: request.headers as Record<string, string>,
          body: request.body as BodyInit | undefined,
          signal: controller.signal,
          credentials: request.credentials ?? options.credentials ?? "include",
        });

        const headers = headersToRecord(response.headers);
        collectSetCookie(response.headers, headers);

        let data: unknown;
        if (response.status === 204 || response.status === 205) {
          data = null;
        } else if (request.responseType === "bytes") {
          data = new Uint8Array(await response.arrayBuffer());
        } else if (request.responseType === "text") {
          data = await response.text();
        } else {
          const text = await response.text();
          if (text.length === 0) {
            data = null;
          } else {
            try {
              data = JSON.parse(text) as unknown;
            } catch {
              if (!response.ok) {
                data = text;
              } else {
                throw new TransportError(
                  "serialization",
                  `Invalid JSON in ${request.method} ${request.url} (status ${response.status})`,
                );
              }
            }
          }
        }

        return {
          status: response.status,
          headers,
          data: data as T,
          url: response.url || request.url,
        };
      } catch (error) {
        if (error instanceof TransportError) throw error;
        if (timedOut) throw new TransportError("timeout", `Request timed out after ${request.timeoutMs}ms`, error);
        if (abortedExternally) throw new TransportError("aborted", "Request was aborted", error);
        if (isTlsError(error)) throw new TransportError("tls", "TLS failure", error);
        throw new TransportError("network", "Network request failed", error);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        if (request.signal) request.signal.removeEventListener("abort", onExternalAbort);
      }
    },
  };
}
