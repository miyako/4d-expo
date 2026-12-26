import { FourDError } from "../errors/four-d-error.js";
import type { CoreRequester } from "../client/requester.js";
import type {
  FourDCatalog,
  FourDCatalogAll,
  FourDDataClassMetadata,
  FourDSingletonMetadata,
} from "../types.js";

export interface CatalogClient {
  get(): Promise<FourDCatalog>;
  getAll(): Promise<FourDCatalogAll>;
  getDataClass(name: string): Promise<FourDDataClassMetadata>;
  refresh(options?: { force?: boolean }): Promise<FourDCatalog>;
}

interface CatalogCacheEntry {
  applicationId: string;
  serverId: string;
  version?: string;
  hash?: string;
  value: FourDCatalog | FourDCatalogAll;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function extractDataClasses(raw: unknown): FourDDataClassMetadata[] {
  if (Array.isArray(raw)) {
    return raw.filter((v): v is FourDDataClassMetadata => !!v && typeof v === "object");
  }
  if (raw && typeof raw === "object") {
    const root = raw as Record<string, unknown>;
    const candidates = [root.dataclasses, root.dataClasses, root.__DATACLASSES, root.data];
    for (const candidate of candidates) {
      if (Array.isArray(candidate)) {
        return candidate.filter((v): v is FourDDataClassMetadata => !!v && typeof v === "object");
      }
      if (candidate && typeof candidate === "object") {
        return Object.values(candidate as Record<string, unknown>).filter(
          (v): v is FourDDataClassMetadata => !!v && typeof v === "object",
        );
      }
    }
  }
  return [];
}

function extractSingletons(raw: unknown): FourDSingletonMetadata[] | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const root = raw as Record<string, unknown>;
  const candidate = root.singletons ?? root.$singletons;
  if (!candidate) return undefined;
  if (Array.isArray(candidate)) {
    return candidate.filter((v): v is FourDSingletonMetadata => !!v && typeof v === "object");
  }
  if (typeof candidate === "object") {
    return Object.values(candidate as Record<string, unknown>).filter(
      (v): v is FourDSingletonMetadata => !!v && typeof v === "object",
    );
  }
  return undefined;
}

function pickVersion(raw: unknown): string | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const root = raw as Record<string, unknown>;
  for (const key of ["version", "__version", "serverVersion"]) {
    if (typeof root[key] === "string") return root[key] as string;
  }
  return undefined;
}

function normalizeCatalog(raw: unknown): FourDCatalog {
  return {
    raw,
    dataclasses: extractDataClasses(raw),
    version: pickVersion(raw),
  };
}

function normalizeCatalogAll(raw: unknown): FourDCatalogAll {
  return {
    raw,
    dataclasses: extractDataClasses(raw),
    singletons: extractSingletons(raw),
    version: pickVersion(raw),
  };
}

export class DefaultCatalogClient implements CatalogClient {
  private readonly cache = new Map<string, CatalogCacheEntry>();
  private readonly requester: CoreRequester;

  constructor(requester: CoreRequester) {
    this.requester = requester;
  }

  private cacheKey(kind: string): string {
    const ctx = this.requester.context.current();
    return [kind, ctx.applicationId, ctx.serverId, ctx.tenantId ?? ""].join("::");
  }

  async get(): Promise<FourDCatalog> {
    const key = this.cacheKey("catalog");
    const cached = this.cache.get(key);
    if (cached) return cached.value as FourDCatalog;
    const response = await this.requester.request<unknown>("GET", this.requester.uri.catalog(), {
      operation: "catalog.get",
    });
    const catalog = normalizeCatalog(response.data);
    this.cache.set(key, {
      applicationId: this.requester.context.current().applicationId,
      serverId: this.requester.context.current().serverId,
      version: catalog.version,
      value: catalog,
    });
    return catalog;
  }

  async getAll(): Promise<FourDCatalogAll> {
    const key = this.cacheKey("catalog-all");
    const cached = this.cache.get(key);
    if (cached) return cached.value as FourDCatalogAll;
    const response = await this.requester.request<unknown>("GET", this.requester.uri.catalogAll(), {
      operation: "catalog.getAll",
    });
    const catalog = normalizeCatalogAll(response.data);
    this.cache.set(key, {
      applicationId: this.requester.context.current().applicationId,
      serverId: this.requester.context.current().serverId,
      version: catalog.version,
      value: catalog,
    });
    return catalog;
  }

  async getDataClass(name: string): Promise<FourDDataClassMetadata> {
    const response = await this.requester.request<unknown>(
      "GET",
      this.requester.uri.catalogDataClass(name),
      { operation: `catalog.getDataClass:${name}` },
    );
    if (!response.data || typeof response.data !== "object" || Array.isArray(response.data)) {
      throw new FourDError("protocol", `Unexpected catalog response for dataclass "${name}"`, {
        details: { status: response.status, raw: response.data, operation: `catalog.getDataClass:${name}` },
      });
    }
    const root = response.data as Record<string, unknown>;
    const metadata =
      root.dataclass && typeof root.dataclass === "object"
        ? (root.dataclass as FourDDataClassMetadata)
        : (response.data as FourDDataClassMetadata);
    return { ...metadata, name: metadata.name ?? name };
  }

  async refresh(options: { force?: boolean } = {}): Promise<FourDCatalog> {
    if (!options.force) return this.get();
    this.cache.clear();
    return this.get();
  }

  /** Candidate attribute names from flattened catalog entries. */
  static attributeNames(metadata: FourDDataClassMetadata): string[] {
    return asArray(metadata.attributes)
      .map((a) => (a && typeof a === "object" ? (a as Record<string, unknown>).name : undefined))
      .filter((n): n is string => typeof n === "string");
  }
}
