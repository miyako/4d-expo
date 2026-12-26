import { FourDError } from "../errors/four-d-error.js";

export interface QueryParams {
  [name: string]: string | number | boolean | readonly string[] | undefined;
}

export interface RestUriBuilderOptions {
  allowInsecureHttp?: boolean;
}

const ABSOLUTE_URL = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;

function encodeSegment(segment: string): string {
  const encoded = encodeURIComponent(segment.startsWith("$") ? segment.slice(1) : segment).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  // 4D REST endpoints such as $catalog, $directory, $upload and $entityset use
  // a literal dollar prefix. Everything after the prefix is still encoded.
  return segment.startsWith("$") ? `$${encoded}` : encoded;
}

function assertSafeSegment(segment: string, what: string): void {
  if (typeof segment !== "string" || segment.length === 0) {
    throw new FourDError("validation", `Invalid ${what}: must be a non-empty string`);
  }
  if (segment === "." || segment === "..") {
    throw new FourDError("validation", `Invalid ${what}: path traversal is not allowed`);
  }
  if (/[\\/]/.test(segment) || segment.includes("\0")) {
    throw new FourDError("validation", `Invalid ${what}: path separators are not allowed`);
  }
  if (/%2f|%5c/i.test(segment)) {
    throw new FourDError("validation", `Invalid ${what}: encoded path separators are not allowed`);
  }
  if (ABSOLUTE_URL.test(segment) || segment.startsWith("//")) {
    throw new FourDError("validation", `Invalid ${what}: absolute URLs are not allowed`);
  }
  if (segment.includes("://")) {
    throw new FourDError("validation", `Invalid ${what}: absolute URLs are not allowed`);
  }
}

function normalizeRestPath(restPath: string | undefined): string {
  const raw = (restPath ?? "/rest").trim();
  if (raw === "" || raw === "/") return "";
  const withLeading = raw.startsWith("/") ? raw : `/${raw}`;
  return withLeading.replace(/\/+$/, "");
}

function normalizeBaseUrl(baseUrl: string, options: RestUriBuilderOptions): string {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new FourDError("validation", `Invalid baseUrl: ${baseUrl}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new FourDError("validation", "baseUrl must use http or https");
  }
  const localHost = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(parsed.hostname);
  if (parsed.protocol !== "https:" && !options.allowInsecureHttp && !localHost) {
    throw new FourDError("validation", "baseUrl must use HTTPS outside explicit development overrides");
  }
  if (parsed.search || parsed.hash) {
    throw new FourDError("validation", "baseUrl must not contain a query string or fragment");
  }
  if (parsed.username || parsed.password) {
    throw new FourDError("validation", "baseUrl must not embed credentials");
  }
  let pathname = parsed.pathname.replace(/\/+$/, "");
  if (/\/\.\.?(\/|$)|%2e%2e|%2e\//i.test(pathname)) {
    throw new FourDError("validation", "baseUrl path must not contain traversal segments");
  }
  if (pathname === "/") pathname = "";
  return `${parsed.origin}${pathname}`;
}

/**
 * Single place where REST URLs are built. Every path segment is validated and
 * encoded independently; query values are encoded exactly once.
 */
export class RestUriBuilder {
  readonly baseUrl: string;
  readonly restPath: string;

  constructor(baseUrl: string, restPath?: string, options: RestUriBuilderOptions = {}) {
    this.baseUrl = normalizeBaseUrl(baseUrl, options);
    this.restPath = normalizeRestPath(restPath);
  }

  private rest(): string {
    return `${this.baseUrl}${this.restPath}`;
  }

  private seg(value: string): string {
    assertSafeSegment(value, "segment");
    return encodeSegment(value);
  }

  private segmentPath(...segments: string[]): string {
    return `${this.rest()}/${segments.map((s) => this.seg(s)).join("/")}`;
  }

  catalog(): string {
    return this.segmentPath("$catalog");
  }

  catalogAll(): string {
    return this.segmentPath("$catalog", "$all");
  }

  catalogDataClass(name: string): string {
    return this.segmentPath("$catalog", name);
  }

  /** Datastore (catalog-level) exposed function, e.g. authentify. */
  catalogFunction(functionName: string): string {
    return this.segmentPath("$catalog", functionName);
  }

  dataClass(name: string): string {
    return this.segmentPath(name);
  }

  dataClassKey(name: string, key: string | number): string {
    assertSafeSegment(name, "dataclass name");
    return `${this.rest()}/${encodeSegment(name)}(${this.encodeKey(key)})`;
  }

  entity(name: string, key: string | number): string {
    return this.dataClassKey(name, key);
  }

  attribute(name: string, key: string | number, attribute: string): string {
    return `${this.dataClassKey(name, key)}/${this.seg(attribute)}`;
  }

  dataClassFunction(name: string, functionName: string): string {
    return this.segmentPath(name, functionName);
  }

  entityFunction(name: string, key: string | number, functionName: string): string {
    return `${this.dataClassKey(name, key)}/${this.seg(functionName)}`;
  }

  entitySet(name: string, id: string): string {
    return this.segmentPath(name, "$entityset", id);
  }

  entitySetRelease(name: string): string {
    return this.segmentPath(name, "$entityset", "$release");
  }

  singleton(name: string): string {
    return this.segmentPath("$singleton", name);
  }

  singletonFunction(singletonName: string, functionName: string): string {
    return `${this.singleton(singletonName)}/${this.seg(functionName)}`;
  }

  upload(): string {
    return this.segmentPath("$upload");
  }

  directoryLogin(): string {
    return this.segmentPath("$directory", "login");
  }

  directoryLogout(): string {
    return this.segmentPath("$directory", "logout");
  }

  private encodeKey(key: string | number): string {
    if (typeof key === "number") {
      if (!Number.isFinite(key)) throw new FourDError("validation", "Invalid entity key: must be finite");
      return encodeSegment(String(key));
    }
    assertSafeSegment(String(key), "entity key");
    return encodeSegment(String(key));
  }

  /**
   * Append query parameters. Accepts an absolute URL produced by this builder or
   * a path relative to the REST root. Array values are repeated only when the
   * caller explicitly opts in via `options.repeated`.
   */
  withQuery(path: string, params: QueryParams, options: { repeated?: boolean } = {}): string {
    const base = this.resolve(path);
    const parts: string[] = [];
    for (const [name, value] of Object.entries(params)) {
      if (value === undefined) continue;
      if (name.length === 0) throw new FourDError("validation", "Query parameter name must not be empty");
      const encodedName = name.startsWith("$")
        ? `$${encodeURIComponent(name.slice(1))}`
        : encodeURIComponent(name);
      if (Array.isArray(value)) {
        if (!options.repeated) {
          throw new FourDError(
            "validation",
            `Repeated query parameter "${name}" is only allowed where the endpoint explicitly supports it`,
          );
        }
        for (const item of value) {
          parts.push(`${encodedName}=${encodeURIComponent(String(item))}`);
        }
      } else {
        parts.push(`${encodedName}=${encodeURIComponent(String(value))}`);
      }
    }
    if (parts.length === 0) return base;
    const hashIndex = base.indexOf("#");
    if (hashIndex >= 0) throw new FourDError("validation", "Resource URI must not contain a fragment");
    const queryIndex = base.indexOf("?");
    const pathPart = queryIndex >= 0 ? base.slice(0, queryIndex) : base;
    const existing = queryIndex >= 0 ? base.slice(queryIndex + 1).split("&").filter(Boolean) : [];
    // Setting a parameter replaces any value already present in the path. This
    // matters for media URIs which arrive with $imageformat already set and
    // for callers overriding a server-provided query value.
    const replacedNames = new Set(
      Object.entries(params)
        .filter(([, value]) => value !== undefined)
        .map(([name]) => name),
    );
    const kept = existing.filter((part) => {
      const rawName = part.split("=")[0] ?? "";
      try {
        return !replacedNames.has(decodeURIComponent(rawName));
      } catch {
        return true;
      }
    });
    const combined = [...kept, ...parts];
    return `${pathPart}?${combined.join("&")}`;
  }

  /** Resolve a server-relative resource URI (or absolute same-origin URI) to a full URL. */
  resolve(pathOrUri: string): string {
    if (ABSOLUTE_URL.test(pathOrUri)) {
      if (pathOrUri.startsWith(`${this.baseUrl}/`) || pathOrUri === this.baseUrl) return pathOrUri;
      // 4D sometimes returns absolute URIs based on the server root; accept
      // same-origin URIs only when they share the base origin.
      try {
        const candidate = new URL(pathOrUri);
        const base = new URL(this.baseUrl);
        if (candidate.origin === base.origin) return pathOrUri;
      } catch {
        /* fallthrough */
      }
      throw new FourDError("validation", "Resource URI must be relative to the configured server");
    }
    if (pathOrUri.startsWith("//")) {
      throw new FourDError("validation", "Protocol-relative resource URIs are not allowed");
    }
    if (pathOrUri.startsWith("/")) return `${this.baseUrl}${pathOrUri}`;
    return `${this.rest()}/${pathOrUri}`;
  }
}
