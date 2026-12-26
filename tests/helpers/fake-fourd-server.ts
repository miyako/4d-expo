import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordedServerRequest {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: unknown;
}

export interface FakeFourDServer {
  url: string;
  port: number;
  state: {
    employees: Map<string, Record<string, unknown>>;
    nextKey: number;
    catalogCalls: number;
    loginCalls: number;
  };
  requests: RecordedServerRequest[];
  close(): Promise<void>;
  reset(): void;
  invalidateSessions(): void;
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  if (chunks.length === 0) return undefined;
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function send(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload).toString(),
    ...headers,
  });
  response.end(payload);
}

function errorBody(code: number, message: string): unknown {
  return { error: { code, message, componentSignature: "REST", errCode: code } };
}

function catalogRaw(): unknown {
  return {
    version: "20 R8-fake",
    dataclasses: [
      {
        name: "Employees",
        primaryKey: "ID",
        attributes: [
          { name: "ID", type: "uuid", primaryKey: true, readOnly: true },
          { name: "name", type: "text" },
          { name: "active", type: "boolean" },
        ],
        methods: ["bulkCreate"],
      },
    ],
    singletons: [],
  };
}

/**
 * Small HTTP black-box double for the 4D REST endpoints used by tests. It is
 * intentionally not presented as a real 4D Server; protocol behavior that
 * requires the real server is tracked as provisional in the compatibility ledger.
 */
export async function startFakeFourDServer(): Promise<FakeFourDServer> {
  let validSession = "fake-session";
  let sessionGeneration = 1;
  const state: FakeFourDServer["state"] = {
    employees: new Map([["1", { __KEY: "1", __STAMP: 1, name: "Ada", active: true }]]),
    nextKey: 2,
    catalogCalls: 0,
    loginCalls: 0,
  };
  const requests: RecordedServerRequest[] = [];

  const handler = async (request: IncomingMessage, response: ServerResponse) => {
    const body = await readBody(request);
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    requests.push({
      method: request.method ?? "GET",
      url: url.pathname + url.search,
      headers: request.headers,
      body,
    });
    const path = url.pathname;
    const method = request.method ?? "GET";
    const cookie = request.headers.cookie ?? "";
    const hasSession = cookie.includes(`JSESSIONID=${validSession}`);

    if (path === "/rest/$catalog/$all" || path === "/rest/$catalog") {
      state.catalogCalls += 1;
      send(response, 200, catalogRaw());
      return;
    }
    if (path === "/rest/$catalog/authentify" && method === "POST") {
      state.loginCalls += 1;
      const credentials = Array.isArray(body) ? (body[0] as Record<string, unknown>) : {};
      if (credentials?.username !== "ada" || credentials?.password !== "secret") {
        send(response, 401, errorBody(401, "Invalid credentials"));
        return;
      }
      send(
        response,
        200,
        { result: { userId: "u1", username: "ada", privilege: "admin" } },
        { "set-cookie": `JSESSIONID=${validSession}; Path=/; HttpOnly` },
      );
      return;
    }
    if (path === "/rest/$directory/login" && method === "POST") {
      state.loginCalls += 1;
      const username = request.headers["username-4d"];
      const password = request.headers["password-4d"];
      if (username !== "ada" || password !== "secret") {
        send(response, 401, errorBody(401, "Invalid credentials"));
        return;
      }
      send(
        response,
        200,
        { result: { userId: "u1", username: "ada", privilege: "admin" } },
        { "set-cookie": `JSESSIONID=${validSession}; Path=/; HttpOnly` },
      );
      return;
    }

    if (path.startsWith("/rest/Employees") || path.startsWith("/rest/$entityset")) {
      if (!hasSession) {
        send(response, 401, errorBody(401, "Authentication required"));
        return;
      }

      if (path === "/rest/Employees" && method === "GET") {
        const top = Number(url.searchParams.get("$top") ?? state.employees.size);
        const skip = Number(url.searchParams.get("$skip") ?? 0);
        let entities = [...state.employees.values()];
        const filter = url.searchParams.get("$filter");
        if (filter && filter.includes("active = true")) {
          entities = entities.filter((e) => e.active === true);
        }
        const page = entities.slice(skip, skip + top);
        send(response, 200, {
          __DATACLASS: "Employees",
          __ENTITYSET: "fake-entity-set",
          __SENTINEL: 1,
          count: entities.length,
          data: page,
        });
        return;
      }

      if (path === "/rest/Employees" && method === "POST" && url.searchParams.get("$method") === "update") {
        if (Array.isArray(body)) {
          // Real 4D executes the batch and returns only the final entity.
          const results = body.map((row) => {
            const value = row as Record<string, unknown>;
            return {
              ...value,
              __KEY: value.__KEY ?? String(state.nextKey++),
              __STAMP: Number(value.__STAMP ?? 0) + 1,
            };
          });
          for (const row of results) state.employees.set(String(row.__KEY), row);
          send(response, 200, results[results.length - 1]);
          return;
        }
        const entity = body as Record<string, unknown>;
        if (entity.__KEY !== undefined) {
          const current = state.employees.get(String(entity.__KEY));
          if (!current) {
            send(response, 404, errorBody(1542, "The entity cannot be found"));
            return;
          }
          if (entity.__STAMP !== current.__STAMP) {
            send(response, 409, errorBody(2016, "The stamp of the entity has changed"));
            return;
          }
          const updated = { ...current, ...entity, __STAMP: Number(current.__STAMP) + 1 };
          state.employees.set(String(entity.__KEY), updated);
          send(response, 200, updated);
          return;
        }
        const key = String(state.nextKey++);
        const created = { ...entity, __KEY: key, __STAMP: 1 };
        state.employees.set(key, created);
        send(response, 200, created);
        return;
      }

      const entityMatch = /^\/rest\/Employees\(([^)]+)\)$/.exec(path);
      if (entityMatch) {
        const key = decodeURIComponent(entityMatch[1]);
        const current = state.employees.get(key);
        if (!current) {
          send(response, 404, errorBody(1542, "The entity cannot be found"));
          return;
        }
        if (method === "GET") {
          send(response, 200, current);
          return;
        }
        if (method === "POST" && url.searchParams.get("$method") === "delete") {
          state.employees.delete(key);
          send(response, 200, {});
          return;
        }
      }
    }

    if (path === "/rest/Employees/$entityset/fake-entity-set" && method === "GET") {
      if (!hasSession) {
        send(response, 401, errorBody(401, "Authentication required"));
        return;
      }
      send(response, 200, {
        __DATACLASS: "Employees",
        __ENTITYSET: "fake-entity-set",
        __SENTINEL: 1,
        count: state.employees.size,
        data: [...state.employees.values()],
      });
      return;
    }

    if (path === "/rest/Employees/$entityset/$release" && method === "POST") {
      if (!hasSession) {
        send(response, 401, errorBody(401, "Authentication required"));
        return;
      }
      send(response, 200, {});
      return;
    }

    send(response, 404, errorBody(404, `No fake route for ${method} ${path}`));
  };

  const server: Server = createServer((req, res) => {
    handler(req, res).catch((error) => {
      send(res, 500, errorBody(500, String(error)));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${address.port}`,
    port: address.port,
    state,
    requests,
    async close() {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
    reset() {
      state.employees = new Map([["1", { __KEY: "1", __STAMP: 1, name: "Ada", active: true }]]);
      state.nextKey = 2;
      state.catalogCalls = 0;
      state.loginCalls = 0;
      requests.length = 0;
      sessionGeneration += 1;
      validSession = `fake-session-${sessionGeneration}`;
    },
    invalidateSessions() {
      // Rotate the accepted cookie; the old cookie is rejected while a fresh
      // login from the client can obtain the new value.
      sessionGeneration += 1;
      validSession = `fake-session-${sessionGeneration}`;
    },
  };
}
