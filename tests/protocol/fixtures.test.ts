import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FourDError, createFourD } from "@4d/core";
import { fakeTransport, memoryCookieJar } from "../helpers/fake-transport.js";
import {
  fixtureHandler,
  loadHttpFixtures,
  type HttpFixture,
} from "../helpers/fixtures.js";

const fixtureFile = fileURLToPath(new URL("../../fixtures/responses/http-fixtures.jsonl", import.meta.url));
const fixtures = loadHttpFixtures(fixtureFile);
const handler = fixtureHandler(fixtures, fixtureFile);

function clientFor(auth: Parameters<typeof createFourD>[0]["auth"], cookieStore?: ReturnType<typeof memoryCookieJar>["store"]) {
  const fake = fakeTransport(handler);
  const client = createFourD({
    baseUrl: "https://example.test",
    applicationId: "fixture-app",
    auth,
    transport: fake.transport,
    cookieStore,
  });
  return { client, fake };
}

describe("recorded HTTP fixtures", () => {
  it("catalog/$all request matches the recorded fixture", async () => {
    const { client, fake } = clientFor({ kind: "guest" });
    const catalog = await client.catalog.getAll();
    expect(catalog.dataclasses.map((d) => d.name)).toEqual(["Employees"]);
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0].method).toBe("GET");
    expect(new URL(fake.requests[0].url).pathname).toBe("/rest/$catalog/$all");
  });

  it("force-login request matches the recorded fixture", async () => {
    const { client, fake } = clientFor({ kind: "force-login" });
    const state = await client.session.login({
      username: "$FIXTURE_USER",
      password: "$FIXTURE_PASSWORD",
    });
    expect(state.status).toBe("authenticated");
    expect(fake.requests[0].method).toBe("POST");
    expect(new URL(fake.requests[0].url).pathname).toBe("/rest/$catalog/authentify");
    expect(JSON.parse(String(fake.requests[0].body))).toEqual([
      { username: "$FIXTURE_USER", password: "$FIXTURE_PASSWORD" },
    ]);
  });

  it("directory login uses the directory endpoint and header names", async () => {
    const { client, fake } = clientFor({ kind: "directory" });
    const state = await client.session.login({
      username: "$FIXTURE_USER",
      password: "$FIXTURE_PASSWORD",
    });
    expect(state.status).toBe("authenticated");
    const request = fake.requests[0];
    expect(new URL(request.url).pathname).toBe("/rest/$directory/login");
    expect(request.headers["username-4D"]).toBe("$FIXTURE_USER");
    expect(request.headers["password-4D"]).toBe("$FIXTURE_PASSWORD");
  });

  it("entity GET decodes __KEY and __STAMP", async () => {
    const { client } = clientFor({ kind: "guest" });
    const entity = await client
      .dataClass<{ name: string }>("Employees")
      .get("1");
    expect(entity.__KEY).toBe("1");
    expect(entity.__STAMP).toBe(3);
    expect(entity.name).toBe("Ada Lovelace");
  });

  it("selection query matches the recorded query and decodes selection metadata", async () => {
    const { client, fake } = clientFor({ kind: "guest" });
    const selection = await client.dataClass("Employees").query({
      filter: "active = true",
      top: 50,
      skip: 0,
    });
    expect(selection.count).toBe(1);
    expect(selection.entities).toHaveLength(1);
    expect(selection.entities[0].__KEY).toBe("1");
    const url = new URL(fake.requests[0].url);
    expect(url.searchParams.get("$filter")).toBe("active = true");
    expect(url.searchParams.get("$top")).toBe("50");
    expect(url.searchParams.get("$skip")).toBe("0");
  });

  it("stale stamp response maps to a typed conflict", async () => {
    const { client } = clientFor({ kind: "guest" });
    await expect(
      client
        .dataClass("Employees")
        .update({ __KEY: "1", __STAMP: 1 }, { name: "Stale Write" }),
    ).rejects.toMatchObject({
      kind: "conflict",
      details: { status: 409, serverCode: 2016 },
    });
  });

  it("404 response maps to not-found", async () => {
    const { client } = clientFor({ kind: "guest" });
    await expect(client.dataClass("Employees").get("999999")).rejects.toBeInstanceOf(FourDError);
    await expect(client.dataClass("Employees").get("999999")).rejects.toMatchObject({
      kind: "not-found",
      details: { status: 404 },
    });
  });

  it("binary media downloads decode as bytes", async () => {
    const { client } = clientFor({ kind: "guest" });
    const bytes = await client.media.download("/rest/Employees(1)/photo");
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.byteLength).toBeGreaterThan(0);
    expect(bytes[0]).toBe(0x89);
    const attachment = await client.media.download("/rest/Attachments(att-1)/payload");
    expect(new TextDecoder().decode(attachment)).toBe("4D fixture attachment payload\n");
  });

  it("every fixture has a unique id and no credential-like literal headers", () => {
    const ids = new Set(fixtures.map((f: HttpFixture) => f.id));
    expect(ids.size).toBe(fixtures.length);
    for (const fixture of fixtures) {
      for (const key of Object.keys(fixture.request.headers ?? {})) {
        expect(key.toLowerCase()).not.toBe("authorization");
      }
    }
  });
});
