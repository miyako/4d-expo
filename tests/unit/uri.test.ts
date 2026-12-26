import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FourDError, RestUriBuilder } from "@4d/core";

interface Vector {
  id: string;
  builder: { baseUrl: string; restPath?: string };
  call: {
    method: string;
    args?: unknown[];
    path?: string;
    params?: Record<string, unknown>;
    options?: { repeated?: boolean };
  };
  expected?: string;
  error?: { kind: string };
}

const vectors = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../contracts/uri-vectors.json", import.meta.url)), "utf8"),
) as { cases: Vector[] };

describe("RestUriBuilder golden vectors", () => {
  for (const vector of vectors.cases) {
    it(vector.id, () => {
      let builder!: RestUriBuilder;
      const invoke = () => {
        builder = new RestUriBuilder(vector.builder.baseUrl, vector.builder.restPath);
        switch (vector.call.method) {
          case "withQuery":
            return builder.withQuery(
              vector.call.path ?? "",
              (vector.call.params ?? {}) as never,
              vector.call.options,
            );
          default: {
            const fn = (builder as unknown as Record<string, (...args: unknown[]) => string>)[
              vector.call.method
            ];
            return fn.apply(builder, vector.call.args ?? []);
          }
        }
      };
      if (vector.error) {
        try {
          invoke();
          throw new Error(`Expected ${vector.id} to throw`);
        } catch (error) {
          expect(error).toBeInstanceOf(FourDError);
          expect((error as FourDError).kind).toBe(vector.error.kind);
        }
      } else {
        expect(invoke()).toBe(vector.expected);
      }
    });
  }

  it("allows plain HTTP only with localhost or explicit override", () => {
    expect(() => new RestUriBuilder("http://example.test")).toThrow(FourDError);
    expect(
      new RestUriBuilder("http://example.test", "/rest", { allowInsecureHttp: true }).catalog(),
    ).toBe("http://example.test/rest/$catalog");
  });

  it("rejects credentials embedded in the base URL", () => {
    expect(() => new RestUriBuilder("https://user:pass@example.test")).toThrow(/credentials/);
  });
});
