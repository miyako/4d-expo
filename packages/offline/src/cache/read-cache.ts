import type { Entity, QueryOptions, Selection } from "@4d/core";
import type { CachedQuery, OfflineScope, OfflineStore } from "../types.js";
import { emptyScope } from "../types.js";

export type CacheLookup<T extends object> =
  | {
      hit: false;
      reason: "miss" | "expired";
    }
  | {
      hit: true;
      selection: Selection<T>;
      fetchedAt: string;
      stale: boolean;
      /** Explicit freshness marker for callers. */
      source: "cache";
    };

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`)
    .join(",")}}`;
}

function queryIdentity(options: QueryOptions): unknown {
  const { signal: _signal, includeRaw: _includeRaw, ...rest } = options;
  return rest;
}

export function buildCacheKey(
  scope: OfflineScope,
  dataClass: string,
  options: QueryOptions,
): string {
  const identity = {
    scope,
    dataClass,
    query: queryIdentity(options),
  };
  return `query:${stableStringify(identity)}`;
}

export interface OfflineCacheOptions {
  store: OfflineStore;
  scope: () => OfflineScope | Partial<OfflineScope>;
  now?: () => Date;
}

/**
 * Read cache for last successful query results. It is intentionally distinct
 * from server entity sets.
 */
export class OfflineCache {
  private readonly store: OfflineStore;
  private readonly scope: () => OfflineScope | Partial<OfflineScope>;
  private readonly now: () => Date;

  constructor(options: OfflineCacheOptions) {
    this.store = options.store;
    this.scope = options.scope;
    this.now = options.now ?? (() => new Date());
  }

  private currentScope(): OfflineScope {
    return { ...emptyScope(), ...this.scope() } as OfflineScope;
  }

  private async loadQuery(scope: OfflineScope, cacheKey: string): Promise<CachedQuery | null> {
    return this.store.transaction(async (tx) => {
      const record = await tx.getQuery(cacheKey);
      if (!record) return null;
      if (
        record.applicationId !== scope.applicationId ||
        record.serverId !== scope.serverId ||
        (record.userId ?? "") !== scope.userId ||
        (record.tenantId ?? "") !== scope.tenantId
      ) {
        return null;
      }
      return record;
    });
  }

  async read<T extends object>(
    dataClass: string,
    options: QueryOptions,
    cacheKey?: string,
  ): Promise<CacheLookup<T>> {
    const scope = this.currentScope();
    const key = cacheKey ?? buildCacheKey(scope, dataClass, options);
    const record = await this.loadQuery(scope, key);
    if (!record) return { hit: false, reason: "miss" };
    const now = this.now();
    const stale = record.expiresAt !== undefined && new Date(record.expiresAt).getTime() <= now.getTime();
    if (stale && record.expiresAt !== undefined && options.extra?.cacheStale === false) {
      return { hit: false, reason: "expired" };
    }
    const entities: Entity<T>[] = [];
    await this.store.transaction(async (tx) => {
      for (const keyValue of record.resultKeys) {
        const cached = await tx.getEntity(scope.serverId, dataClass, keyValue, scope);
        if (cached) {
          entities.push(cached.payload as Entity<T>);
        }
      }
    });
    const meta = (record.responseMeta ?? {}) as Record<string, unknown>;
    const selection: Selection<T> = {
      entities,
      count: typeof meta.__COUNT === "number" ? meta.__COUNT : entities.length,
      first: typeof meta.__FIRST === "number" ? meta.__FIRST : 0,
      sent: entities.length,
      entityModel: typeof meta.__entityModel === "string" ? meta.__entityModel : undefined,
      globalStamp: typeof meta.__GlobalStamp === "number" ? meta.__GlobalStamp : undefined,
      raw: meta,
    };
    return {
      hit: true,
      selection,
      fetchedAt: record.fetchedAt,
      stale,
      source: "cache",
    };
  }

  async write<T extends object>(
    dataClass: string,
    options: QueryOptions,
    selection: Selection<T>,
    ttlMs?: number,
  ): Promise<void> {
    const scope = this.currentScope();
    const key = buildCacheKey(scope, dataClass, options);
    const now = this.now();
    const fetchedAt = now.toISOString();
    const expiresAt =
      ttlMs !== undefined ? new Date(now.getTime() + ttlMs).toISOString() : undefined;
    await this.store.transaction(async (tx) => {
      for (const entity of selection.entities) {
        await tx.putEntity({
          applicationId: scope.applicationId,
          serverId: scope.serverId,
          userId: scope.userId || undefined,
          tenantId: scope.tenantId || undefined,
          dataClass,
          entityKey: String(entity.__KEY),
          stamp: typeof entity.__STAMP === "number" ? entity.__STAMP : undefined,
          payload: entity,
          fetchedAt,
        });
      }
      await tx.putQuery({
        cacheKey: key,
        applicationId: scope.applicationId,
        serverId: scope.serverId,
        userId: scope.userId || undefined,
        tenantId: scope.tenantId || undefined,
        dataClass,
        query: queryIdentity(options),
        resultKeys: selection.entities.map((e) => String(e.__KEY)),
        responseMeta: selection.raw,
        fetchedAt,
        expiresAt,
      });
    });
  }

  async invalidate(dataClass: string, options: QueryOptions): Promise<void> {
    const scope = this.currentScope();
    const key = buildCacheKey(scope, dataClass, options);
    await this.store.transaction(async (tx) => {
      await tx.deleteQuery(key);
    });
  }

  /** Remove all cached data for the current user/tenant scope. */
  async clearScope(): Promise<void> {
    const scope = this.currentScope();
    await this.store.transaction(async (tx) => {
      await tx.deleteScope(scope);
    });
  }
}
