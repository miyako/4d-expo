import { describe, expect, it } from "vitest";
import {
  FourDError,
  deserializeFourDError,
  redactHeaders,
  redactSecrets,
  serializeFourDError,
} from "@4d/core";

describe("FourDError", () => {
  it("serializes and restores typed details", () => {
    const original = new FourDError("conflict", "stamp changed", {
      details: {
        status: 409,
        serverCode: 2016,
        serverMessage: "The stamp of the entity has changed",
        retryable: false,
        operation: "update:Employees:1",
        raw: { error: { code: 2016 } },
      },
    });
    const serialized = serializeFourDError(original);
    const restored = deserializeFourDError(serialized);
    expect(restored).toBeInstanceOf(FourDError);
    expect(restored.kind).toBe("conflict");
    expect(restored.message).toBe("stamp changed");
    expect(restored.details.status).toBe(409);
    expect(restored.details.serverCode).toBe(2016);
    expect(restored.details.operation).toBe("update:Employees:1");
    expect(restored.details.retryable).toBe(false);
  });

  it("redacts nested secrets in raw payloads and headers", () => {
    const redacted = redactSecrets({
      user: "ada",
      password: "p@ss",
      nested: {
        token: "abc",
        cookie: "JSESSIONID=1",
        authorization: "Bearer abc",
        safe: "visible",
      },
      credentials: { username: "ada", password: "p@ss" },
    }) as Record<string, any>;
    expect(redacted.password).toBe("[redacted]");
    expect(redacted.nested.token).toBe("[redacted]");
    expect(redacted.nested.cookie).toBe("[redacted]");
    expect(redacted.nested.authorization).toBe("[redacted]");
    expect(redacted.nested.safe).toBe("visible");
    expect(redacted.credentials.username).toBe("ada");
    expect(redacted.credentials.password).toBe("[redacted]");

    const headers = redactHeaders({
      authorization: "Bearer abc",
      Cookie: "JSESSIONID=1",
      "x-api-key": "abc",
      accept: "application/json",
    });
    expect(headers.accept).toBe("application/json");
    expect(headers.authorization).toBe("[redacted]");
    expect(headers.Cookie).toBe("[redacted]");

    const serialized = serializeFourDError(
      new FourDError("authentication", "login failed", {
        details: { raw: { password: "p@ss", sessionId: "abs" } },
      }),
    );
    expect(JSON.stringify(serialized)).not.toContain("p@ss");
    expect(JSON.stringify(serialized)).not.toContain("abs");
  });

  it("defaults retryability by kind", () => {
    expect(new FourDError("network", "x").details.retryable).toBe(true);
    expect(new FourDError("timeout", "x").details.retryable).toBe(true);
    expect(new FourDError("validation", "x").details.retryable).toBe(false);
    expect(
      new FourDError("network", "x", { details: { retryable: false } }).details.retryable,
    ).toBe(false);
  });
});
