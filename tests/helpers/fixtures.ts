import { readFileSync } from "node:fs";
import path from "node:path";
import type { HttpRequest, HttpResponse } from "@4d/core";
import type { FakeHandler } from "./fake-transport.js";

export interface HttpFixture {
  schemaVersion: string;
  id: string;
  request: {
    method: string;
    path: string;
    query?: Record<string, string | number | boolean | string[]>;
    headers?: Record<string, string>;
    body?: unknown;
  };
  response: {
    status: number;
    headers?: Record<string, string>;
    body?: unknown;
    bodyFile?: string;
    bodySha256?: string;
  };
  assertions?: Record<string, unknown>;
  compatibility?: Record<string, unknown>;
}

export function loadHttpFixtures(file: string): HttpFixture[] {
  return readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as HttpFixture);
}

function queryString(query: Record<string, unknown> | undefined): string[] {
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(query ?? {})) {
    if (Array.isArray(value)) {
      for (const item of value) pairs.push(`${key}=${String(item)}`);
    } else {
      pairs.push(`${key}=${String(value)}`);
    }
  }
  return pairs.map((pair) => {
    const [k, ...rest] = pair.split("=");
    return `${encodeURIComponent(k)}=${encodeURIComponent(rest.join("="))}`;
  });
}

function normalizedSearch(url: URL): string {
  const entries = [...url.searchParams.entries()].map(
    ([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`,
  );
  entries.sort();
  return entries.join("&");
}

function expectedSearch(fixture: HttpFixture): string {
  const entries: string[] = [];
  for (const [key, value] of Object.entries(fixture.request.query ?? {})) {
    if (Array.isArray(value)) {
      for (const item of value) entries.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(item))}`);
    } else {
      entries.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
    }
  }
  entries.sort();
  return entries.join("&");
}

export function loadFixtureBody(
  fixture: HttpFixture,
  fixtureFile: string,
): unknown {
  const response = fixture.response;
  if (response.bodyFile) {
    const bodyPath = path.resolve(path.dirname(fixtureFile), response.bodyFile);
    const contentType = response.headers?.["content-type"] ?? "";
    const bytes = readFileSync(bodyPath);
    if (contentType.includes("json")) return JSON.parse(bytes.toString("utf8"));
    return new Uint8Array(bytes);
  }
  return response.body;
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

export function matchesFixture(fixture: HttpFixture, request: HttpRequest): boolean {
  if (fixture.request.method !== request.method) return false;
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }
  if (url.pathname !== fixture.request.path) return false;
  if (normalizedSearch(url) !== expectedSearch(fixture)) return false;
  if (fixture.request.body !== undefined && fixture.request.body !== null) {
    let body: unknown = request.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        // compare raw strings below
      }
    }
    if (typeof body !== "string" && !deepEqual(body, fixture.request.body)) return false;
    if (typeof body === "string" && body !== JSON.stringify(fixture.request.body)) return false;
  }
  return true;
}

export function fixtureHandler(fixtures: HttpFixture[], fixtureFile: string): FakeHandler {
  return (request: HttpRequest): HttpResponse => {
    const fixture = fixtures.find((candidate) => matchesFixture(candidate, request));
    if (!fixture) {
      throw new Error(
        `No fixture matched ${request.method} ${request.url} body=${typeof request.body === "string" ? request.body : "[binary]"}`,
      );
    }
    return {
      status: fixture.response.status,
      url: request.url,
      headers: fixture.response.headers ?? { "content-type": "application/json" },
      data: loadFixtureBody(fixture, fixtureFile),
    };
  };
}
