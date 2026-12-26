import type { CachedEntity, CachedQuery, OutboxMutation, OutboxStatus } from "@4d/core";
import type {
  OfflineScope,
  OfflineStore,
  OfflineTransaction,
  PendingAttachment,
} from "../types.js";

interface State {
  entities: Map<string, CachedEntity>;
  queries: Map<string, CachedQuery>;
  mutations: Map<string, OutboxMutation>;
  attachments: Map<string, PendingAttachment>;
  cursors: Map<string, unknown>;
}

function entityKey(applicationId: string, serverId: string, userId: string, tenantId: string, dataClass: string, key: string) {
  return [applicationId, serverId, userId, tenantId, dataClass, key].join("\u0000");
}

function mutationScopeKey(m: OutboxMutation): string {
  return [m.applicationId, m.serverId, m.userId ?? "", m.tenantId ?? ""].join("\u0000");
}

function scopeKey(s: OfflineScope): string {
  return [s.applicationId, s.serverId, s.userId, s.tenantId].join("\u0000");
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function scopeFrom(
  record: { applicationId: string; serverId: string; userId?: string; tenantId?: string },
): OfflineScope {
  return {
    applicationId: record.applicationId,
    serverId: record.serverId,
    userId: record.userId ?? "",
    tenantId: record.tenantId ?? "",
  };
}

function matchesScope(mutation: OutboxMutation, scope?: OfflineScope): boolean {
  if (!scope) return true;
  return mutationScopeKey(mutation) === scopeKey(scope);
}

function createTransaction(state: State, defaults: Partial<OfflineScope> = {}): OfflineTransaction {
  const scopeWithDefaults = (scope?: Partial<OfflineScope>): OfflineScope => ({
    applicationId: scope?.applicationId ?? defaults.applicationId ?? "",
    serverId: scope?.serverId ?? defaults.serverId ?? "",
    userId: scope?.userId ?? defaults.userId ?? "",
    tenantId: scope?.tenantId ?? defaults.tenantId ?? "",
  });

  return {
    async getEntity(serverId, dataClass, key, scope) {
      const s = scopeWithDefaults({ ...scope, serverId });
      const stored = state.entities.get(
        entityKey(s.applicationId, s.serverId, s.userId, s.tenantId, dataClass, key),
      );
      return stored ? clone(stored) : null;
    },
    async putEntity(record) {
      state.entities.set(
        entityKey(
          record.applicationId,
          record.serverId,
          record.userId ?? "",
          record.tenantId ?? "",
          record.dataClass,
          record.entityKey,
        ),
        clone(record),
      );
    },
    async deleteEntity(serverId, dataClass, key, scope) {
      const s = scopeWithDefaults({ ...scope, serverId });
      state.entities.delete(
        entityKey(s.applicationId, s.serverId, s.userId, s.tenantId, dataClass, key),
      );
    },
    async putQuery(record) {
      state.queries.set(record.cacheKey, clone(record));
    },
    async getQuery(cacheKey) {
      const stored = state.queries.get(cacheKey);
      return stored ? clone(stored) : null;
    },
    async deleteQuery(cacheKey) {
      state.queries.delete(cacheKey);
    },
    async enqueue(mutation) {
      if (state.mutations.has(mutation.mutationId)) {
        throw new Error(`Mutation ${mutation.mutationId} is already queued`);
      }
      state.mutations.set(mutation.mutationId, clone(mutation));
    },
    async nextPending(limit, scope) {
      return [...state.mutations.values()]
        .filter((m) => m.status === "pending" && matchesScope(m, scope))
        .sort((a, b) => a.sequence - b.sequence)
        .slice(0, limit)
        .map(clone);
    },
    async listMutations(scope, status) {
      return [...state.mutations.values()]
        .filter((m) => matchesScope(m, scope) && (status === undefined || m.status === status))
        .sort((a, b) => a.sequence - b.sequence)
        .map(clone);
    },
    async updateMutation(id, patch) {
      const existing = state.mutations.get(id);
      if (!existing) throw new Error(`Unknown mutation ${id}`);
      state.mutations.set(id, clone({ ...existing, ...patch, mutationId: id }));
    },
    async nextSequence(scope) {
      let max = 0;
      for (const m of state.mutations.values()) {
        if (matchesScope(m, scope) && m.sequence > max) max = m.sequence;
      }
      return max + 1;
    },
    async putAttachment(attachment) {
      state.attachments.set(attachment.attachmentId, clone(attachment));
    },
    async getAttachmentsForMutation(mutationId) {
      return [...state.attachments.values()]
        .filter((a) => a.mutationId === mutationId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map(clone);
    },
    async updateAttachment(id, patch) {
      const existing = state.attachments.get(id);
      if (!existing) throw new Error(`Unknown attachment ${id}`);
      state.attachments.set(id, clone({ ...existing, ...patch, attachmentId: id }));
    },
    async getCursor(scope, channel) {
      return state.cursors.get(`${scopeKey(scope)}\u0000${channel}`);
    },
    async setCursor(scope, channel, cursor) {
      state.cursors.set(`${scopeKey(scope)}\u0000${channel}`, clone(cursor));
    },
    async deleteScope(scope) {
      for (const [k, v] of state.entities) {
        if (scopeKey(scopeFrom(v)) === scopeKey(scope)) state.entities.delete(k);
      }
      for (const [k, v] of state.queries) {
        if (scopeKey(scopeFrom(v)) === scopeKey(scope)) state.queries.delete(k);
      }
      for (const [k, v] of state.mutations) {
        if (scopeKey(scopeFrom(v)) === scopeKey(scope)) state.mutations.delete(k);
      }
      for (const key of [...state.cursors.keys()]) {
        if (key.startsWith(`${scopeKey(scope)}\u0000`)) state.cursors.delete(key);
      }
    },
  };
}

/**
 * In-memory OfflineStore reference implementation. Useful for tests and for
 * hosts that provide their own durability layer.
 */
export class MemoryOfflineStore implements OfflineStore {
  private state: State = {
    entities: new Map(),
    queries: new Map(),
    mutations: new Map(),
    attachments: new Map(),
    cursors: new Map(),
  };
  private queue: Promise<unknown> = Promise.resolve();
  readonly defaultScope?: OfflineScope;

  constructor(options: { defaultScope?: OfflineScope } = {}) {
    this.defaultScope = options.defaultScope;
  }

  async initialize(): Promise<void> {
    // nothing to do
  }

  async close(): Promise<void> {
    // nothing to do
  }

  async transaction<T>(fn: (tx: OfflineTransaction) => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const draft: State = {
        entities: new Map([...this.state.entities].map(([k, v]) => [k, clone(v)])),
        queries: new Map([...this.state.queries].map(([k, v]) => [k, clone(v)])),
        mutations: new Map([...this.state.mutations].map(([k, v]) => [k, clone(v)])),
        attachments: new Map([...this.state.attachments].map(([k, v]) => [k, clone(v)])),
        cursors: new Map([...this.state.cursors].map(([k, v]) => [k, clone(v)])),
      };
      const tx = createTransaction(draft, this.defaultScope ?? {});
      const result = await fn(tx);
      this.state = draft;
      return result;
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

export function normalizeScope(scope: Partial<OfflineScope> | undefined): OfflineScope {
  return {
    applicationId: scope?.applicationId ?? "",
    serverId: scope?.serverId ?? "",
    userId: scope?.userId ?? "",
    tenantId: scope?.tenantId ?? "",
  };
}

export const _internal = { entityKey, scopeKey, mutationScopeKey, clone, scopeFrom };
