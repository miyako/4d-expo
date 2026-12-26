import { describe, expect, it } from "vitest";
import { createFourD } from "@4d/core";
import { fakeTransport, jsonResponse, makeClient, memoryCookieJar } from "../helpers/fake-transport.js";

describe("session behavior", () => {
  it("coalesces concurrent login calls into a single request", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { client, fake } = makeClient(
      async (request) => {
        await gate;
        return jsonResponse(request.url, { result: { userId: "u1" } });
      },
      { auth: { kind: "force-login" } },
    );
    const a = client.session.login({ username: "ada", password: "secret" });
    const b = client.session.login({ username: "ada", password: "secret" });
    release();
    const [stateA, stateB] = await Promise.all([a, b]);
    expect(stateA).toEqual(stateB);
    expect(stateA.status).toBe("authenticated");
    expect(fake.requests).toHaveLength(1);
  });

  it("captures Set-Cookie from login and injects it on the next request", async () => {
    const jar = memoryCookieJar();
    const { client, fake } = makeClient(
      (request) => {
        if (new URL(request.url).pathname === "/rest/$directory/login") {
          return jsonResponse(request.url, { result: { userId: "u1" } }, 200, {
            "set-cookie": "JSESSIONID=opaque-1; Path=/; HttpOnly",
          });
        }
        return jsonResponse(request.url, {
          __ENTITYSET: "es-1",
          __SENTINEL: 1,
          count: 0,
          data: [],
        });
      },
      { auth: { kind: "directory" }, cookieStore: jar.store },
    );
    await client.session.login({ username: "ada", password: "secret" });
    expect(jar.value).toBe("JSESSIONID=opaque-1");
    await client.dataClass("Employees").query();
    const queryRequest = fake.requests[1];
    expect(queryRequest.headers.cookie).toBe("JSESSIONID=opaque-1");
  });

  it("re-authenticates and retries an idempotent GET exactly once", async () => {
    let authentications = 0;
    let protectedGets = 0;
    const { client, fake } = makeClient(
      (request) => {
        const path = new URL(request.url).pathname;
        if (path === "/rest/$catalog/authentify") {
          authentications += 1;
          return jsonResponse(request.url, { result: { userId: "u1" } });
        }
        if (path === "/rest/Employees") {
          protectedGets += 1;
          if (protectedGets === 1) {
            return jsonResponse(request.url, { error: { message: "session expired" } }, 401);
          }
          return jsonResponse(request.url, {
            __ENTITYSET: "es-1",
            __SENTINEL: 1,
            count: 0,
            data: [],
          });
        }
        throw new Error(`Unexpected request ${path}`);
      },
      {
        auth: { kind: "force-login" },
        credentials: async () => ({ username: "ada", password: "secret" }),
      },
    );
    await client.session.login({ username: "ada", password: "secret" });
    const selection = await client.dataClass("Employees").query();
    expect(selection.entities).toEqual([]);
    expect(protectedGets).toBe(2);
    expect(authentications).toBe(2);
    expect(fake.requests.filter((r) => r.method === "GET")).toHaveLength(2);
  });

  it("does not retry a non-idempotent write after 401", async () => {
    let authentications = 0;
    let createAttempts = 0;
    const { client } = makeClient(
      (request) => {
        const path = new URL(request.url).pathname;
        if (path === "/rest/$catalog/authentify") {
          authentications += 1;
          return jsonResponse(request.url, { result: { userId: "u1" } });
        }
        if (path === "/rest/Employees") {
          createAttempts += 1;
          return jsonResponse(request.url, { error: { message: "not authenticated" } }, 401);
        }
        throw new Error(`Unexpected request ${path}`);
      },
      {
        auth: { kind: "force-login" },
        credentials: async () => ({ username: "ada", password: "secret" }),
      },
    );
    await client.session.login({ username: "ada", password: "secret" });
    await expect(client.dataClass("Employees").create({ name: "Ada" })).rejects.toMatchObject({
      kind: "session-expired",
      details: { status: 401 },
    });
    expect(createAttempts).toBe(1);
    expect(authentications).toBe(1);
    expect(client.session.state().status).toBe("expired");
  });

  it("classifies 4D permission failures returned as HTTP 401 as authorization", async () => {
    let authentications = 0;
    let createAttempts = 0;
    const { client } = makeClient(
      (request) => {
        const path = new URL(request.url).pathname;
        if (path === "/rest/$catalog/authentify") {
          authentications += 1;
          return jsonResponse(request.url, { result: { userId: "u1" } });
        }
        if (path === "/rest/Employees") {
          createAttempts += 1;
          return jsonResponse(
            request.url,
            { __ERROR: [{ message: "権限がありません", errCode: 1559 }] },
            401,
          );
        }
        throw new Error(`Unexpected request ${path}`);
      },
      {
        auth: { kind: "force-login" },
        credentials: async () => ({ username: "ada", password: "secret" }),
      },
    );
    await client.session.login({ username: "ada", password: "secret" });
    await expect(client.dataClass("Employees").create({ name: "Ada" })).rejects.toMatchObject({
      kind: "authorization",
      details: { status: 401, serverCode: 1559 },
    });
    expect(createAttempts).toBe(1);
    expect(authentications).toBe(1);
    expect(client.session.state().status).toBe("authenticated");
  });

  it("ignores credential fields in server error payloads", async () => {
    const { client } = makeClient(
      (request) =>
        jsonResponse(
          request.url,
          { error: { code: 1, message: "bad login", password: "leaked", token: "leaked" } },
          401,
        ),
      { auth: { kind: "directory" } },
    );
    let caught: unknown;
    try {
      await client.session.login({ username: "ada", password: "secret" });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeTruthy();
    expect(JSON.stringify((caught as { toJSON(): unknown }).toJSON())).not.toContain("leaked");
  });
});
