import {
  createFourD,
  type FourDClient,
  type FourDConfig,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
} from "@4d/core";

export type FakeHandler = (
  request: HttpRequest,
) => HttpResponse | Promise<HttpResponse>;

export interface FakeTransport {
  transport: HttpTransport;
  requests: HttpRequest[];
  handler: FakeHandler;
}

export function fakeTransport(handler: FakeHandler): FakeTransport {
  const state: FakeTransport = {
    requests: [],
    handler,
    transport: {
      managesCookies: false,
      async send<T = unknown>(request: HttpRequest): Promise<HttpResponse<T>> {
        state.requests.push(request);
        return (await state.handler(request)) as HttpResponse<T>;
      },
    },
  };
  return state;
}

export function jsonResponse(
  url: string,
  data: unknown,
  status = 200,
  headers: Record<string, string> = {},
): HttpResponse {
  return {
    status,
    url,
    data,
    headers: { "content-type": "application/json", ...headers },
  };
}

export function makeClient(
  handler: FakeHandler,
  overrides: Partial<FourDConfig> = {},
): { client: FourDClient; fake: FakeTransport } {
  const fake = fakeTransport(handler);
  const client = createFourD({
    baseUrl: "https://example.test",
    applicationId: "test-app",
    auth: { kind: "guest" },
    transport: fake.transport,
    ...overrides,
  });
  return { client, fake };
}

export interface MemoryCookieJar {
  store: import("@4d/core").CookieStore;
  value?: string;
  setCalls: Array<{ url: string; headers: readonly string[] }>;
  cleared: number;
}

export function memoryCookieJar(): MemoryCookieJar {
  const jar: MemoryCookieJar = {
    setCalls: [],
    cleared: 0,
    store: {
      async getForUrl() {
        return jar.value;
      },
      async setFromResponse(url, headers) {
        jar.setCalls.push({ url, headers });
        const pairs = headers
          .map((h) => h.split(";")[0]?.trim())
          .filter((h): h is string => !!h);
        if (pairs.length > 0) jar.value = pairs.join("; ");
      },
      async clearForUrl() {
        jar.value = undefined;
        jar.cleared += 1;
      },
      async hasSession() {
        return jar.value !== undefined;
      },
      async getCapabilities() {
        return { persistent: false, readable: true, supportsMultipleDomains: false };
      },
    },
  };
  return jar;
}
