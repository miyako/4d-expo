import { createFetchTransport, type HttpTransport } from "@4d/core";

export interface ExpoTransportOptions {
  /** Inject a fetch implementation (useful for tests or expo/fetch). */
  fetch?: typeof fetch;
  credentials?: "include" | "omit";
}

/**
 * Expo transport. React Native's fetch keeps a native cookie jar; Set-Cookie
 * visibility varies by platform, so the cookie adapter remains replaceable.
 * Capabilities must be verified on physical devices (see compatibility ledger).
 */
export function expoTransport(options: ExpoTransportOptions = {}): HttpTransport {
  return createFetchTransport({
    fetch: options.fetch ?? globalThis.fetch,
    credentials: options.credentials ?? "include",
  });
}
