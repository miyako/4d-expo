import { describe, expect, it } from "vitest";
import { jsonResponse, makeClient } from "../helpers/fake-transport.js";

function parseBody(request: { body?: unknown }): unknown {
  if (typeof request.body !== "string") return request.body;
  try {
    return JSON.parse(request.body);
  } catch {
    return request.body;
  }
}

describe("function invocation", () => {
  it("uses POST with JSON argument arrays for class, entity, datastore and singleton functions", async () => {
    const { client, fake } = makeClient((request) =>
      jsonResponse(request.url, { result: { kind: "ok" } }),
    );
    expect(await client.functions.dataClass("Employees", "mobileSearch", ["active = true", 5])).toEqual({
      kind: "ok",
    });
    expect(await client.functions.entity("Employees", "1", "touch")).toEqual({ kind: "ok" });
    expect(await client.functions.datastore("mobileCapabilities")).toEqual({ kind: "ok" });
    expect(await client.functions.singleton("AppSettings", "mobileSettings", [1])).toEqual({
      kind: "ok",
    });

    const paths = fake.requests.map((r) => {
      const url = new URL(r.url);
      return `${r.method} ${url.pathname}`;
    });
    expect(paths).toEqual([
      "POST /rest/Employees/mobileSearch",
      "POST /rest/Employees(1)/touch",
      "POST /rest/$catalog/mobileCapabilities",
      "POST /rest/$singleton/AppSettings/mobileSettings",
    ]);
    expect(fake.requests.map((r) => parseBody(r))).toEqual([
      ["active = true", 5],
      [],
      [],
      [1],
    ]);
    expect(fake.requests.every((r) => r.headers["content-type"] === "application/json")).toBe(true);
  });

  it("rejects functions that are not in the application allowlist", async () => {
    const { client, fake } = makeClient(
      (request) => jsonResponse(request.url, { result: true }),
      { functionAllowlist: ["mobileSearch"] },
    );
    await expect(client.functions.entity("Employees", "1", "touch")).rejects.toMatchObject({
      kind: "authorization",
    });
    await expect(client.dataClass("Employees").callOn("1", "touch")).rejects.toMatchObject({
      kind: "authorization",
    });
    expect(fake.requests).toHaveLength(0);
    await expect(
      client.functions.datastore("notAllowlisted", []),
    ).rejects.toMatchObject({ kind: "authorization" });
  });

  it("sends atomic batch writes with $method=update and $atomic=true", async () => {
    const { client, fake } = makeClient((request) => {
      const url = new URL(request.url);
      expect(url.searchParams.get("$method")).toBe("update");
      expect(url.searchParams.get("$atomic")).toBe("true");
      const rows = parseBody(request) as Array<Record<string, unknown>>;
      const results = rows.map((row, index) => ({ ...row, __KEY: String(index + 1), __STAMP: 1 }));
      return jsonResponse(request.url, results[results.length - 1]);
    });
    const last = await client
      .dataClass<{ name: string }>("Employees")
      .saveMany([{ name: "A" }, { name: "B" }], { atomic: true });
    // 4D returns only the last entity from a batch request.
    expect(last.name).toBe("B");
    expect(fake.requests).toHaveLength(1);
    expect(parseBody(fake.requests[0])).toEqual([{ name: "A" }, { name: "B" }]);
    expect(new URL(fake.requests[0].url).searchParams.get("$atomic")).toBe("true");
  });
});

describe("query expansion and deferred relations", () => {
  it("leaves deferred relations in place and only requests expansion when asked", async () => {
    const { client, fake } = makeClient((request) => {
      const url = new URL(request.url);
      const expanded = url.searchParams.get("$expand") === "manager";
      return jsonResponse(request.url, {
        __COUNT: 1,
        __SENT: 1,
        __FIRST: 0,
        data: [
          {
            __KEY: "1",
            __STAMP: 1,
            name: "Ada",
            manager: {
              __deferred: { uri: "/rest/Employees(2)", __stamp: 3 },
              ...(expanded ? { name: "Grace" } : {}),
            },
          },
        ],
      });
    });

    const plain = await client.dataClass<{ name: string; manager?: unknown }>("Employees").query();
    expect(fake.requests[0].url).not.toContain("$expand");
    expect((plain.entities[0].manager as { __deferred: { uri: string } }).__deferred.uri).toBe(
      "/rest/Employees(2)",
    );

    const expanded = await client
      .dataClass<{ name: string; manager?: unknown }>("Employees")
      .query({ expand: ["manager"] });
    expect(new URL(fake.requests[1].url).searchParams.get("$expand")).toBe("manager");
    expect((expanded.entities[0].manager as { name: string }).name).toBe("Grace");
    expect(fake.requests).toHaveLength(2);
  });
});

describe("media transport", () => {
  it("uploads images as binary with $rawPict=true and binaries with $binary=true", async () => {
    const { client, fake } = makeClient((request) =>
      jsonResponse(request.url, { result: { id: `uploaded-${fake.requests.length}` } }),
    );
    const png = new Uint8Array([137, 80, 78, 71]);
    const image = await client.media.upload(png, { kind: "image", mimeType: "image/png" });
    expect(image.id).toBe("uploaded-1");
    expect(image.reference).toEqual({ ID: "uploaded-1" });
    const binary = await client.media.upload(new Uint8Array([0, 1, 2]), {
      kind: "binary",
      mimeType: "application/octet-stream",
    });
    expect(binary.id).toBe("uploaded-2");

    const imageUrl = new URL(fake.requests[0].url);
    expect(imageUrl.pathname).toBe("/rest/$upload");
    expect(imageUrl.searchParams.get("$rawPict")).toBe("true");
    expect(fake.requests[0].method).toBe("POST");
    expect(fake.requests[0].headers["content-type"]).toBe("image/png");
    expect(fake.requests[0].body).toBe(png);
    const binaryUrl = new URL(fake.requests[1].url);
    expect(binaryUrl.searchParams.get("$binary")).toBe("true");
    expect(binaryUrl.searchParams.get("$rawPict")).toBeNull();
    expect(fake.requests[1].headers["content-type"]).toBe("application/octet-stream");
  });

  it("rejects URI-only file sources until a platform adapter supplies bytes", async () => {
    const { client, fake } = makeClient((request) =>
      jsonResponse(request.url, { result: { id: "unused" } }),
    );
    await expect(
      client.media.upload({ uri: "file:///photo.png" }, { kind: "image", mimeType: "image/png" }),
    ).rejects.toMatchObject({ kind: "unsupported" });
    expect(fake.requests).toHaveLength(0);
  });

  it("resolves deferred image URIs with version/format and downloads protected bytes through transport", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const { client, fake } = makeClient((request) =>
      jsonResponse(request.url, request.responseType === "bytes" ? bytes : { ok: true }),
    );
    const deferred = {
      __deferred: { uri: "/rest/Employees(1)/photo?$imageformat=png", __stamp: 9 },
    } as never;
    const uri = client.media.imageUri(deferred, { version: 9, format: "jpeg" });
    const url = new URL(uri);
    expect(url.pathname).toBe("/rest/Employees(1)/photo");
    expect(url.searchParams.get("$version")).toBe("9");
    expect(url.searchParams.get("$imageformat")).toBe("jpeg");

    const downloaded = await client.media.download("/rest/Employees(1)/photo");
    expect(downloaded).toEqual(bytes);
    expect(fake.requests[0].method).toBe("GET");
    expect(fake.requests[0].responseType).toBe("bytes");
    expect(fake.requests[0].headers.accept).toBe("*/*");
  });
});
