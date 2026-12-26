import {
  FourDError,
  isFourDError,
  serializeFourDError,
  type FourDAppContext,
  type OutboxMutation,
  type SyncBatch,
  type SyncProvider,
} from "@4d/core";
import type { OfflineScope, OfflineStore } from "../types.js";
import { emptyScope } from "../types.js";
import type { MutationExecutor, Outbox, OutboxReplayReport } from "../outbox/outbox.js";
import type { OfflineCache } from "../cache/read-cache.js";

export interface SyncReport {
  pushed: OutboxReplayReport;
  pulled: {
    available: boolean;
    batches: number;
    changes: number;
    tombstones: number;
    hasMore: boolean;
    cursor?: unknown;
  };
}

export interface SyncState {
  syncing: boolean;
  pending: number;
  lastSyncedAt?: string;
  lastReport?: SyncReport;
  lastError?: ReturnType<typeof serializeFourDError>;
  deltaSyncSupported: boolean;
}

export interface SyncEngineOptions {
  store: OfflineStore;
  scope: () => OfflineScope | Partial<OfflineScope>;
  outbox: Outbox;
  cache?: OfflineCache;
  context: () => FourDAppContext;
  provider?: SyncProvider;
  supportsDeltaSync?: boolean;
  now?: () => Date;
}

function providerExecutor(
  provider: SyncProvider,
  context: FourDAppContext,
): MutationExecutor {
  return {
    async execute(mutation: OutboxMutation) {
      const result = await provider.push([mutation], context);
      const accepted = result.accepted.find((a) => a.mutationId === mutation.mutationId);
      if (accepted) return { result: accepted.result };
      const conflict = result.conflicts?.find((c) => c.mutationId === mutation.mutationId);
      if (conflict) {
        throw new FourDError("conflict", `Server reported a conflict for ${mutation.mutationId}`, {
          details: {
            raw: conflict.serverEntity,
            operation: `sync.push:${mutation.dataClass}`,
            retryable: false,
          },
        });
      }
      const error = result.errors?.find((e) => e.mutationId === mutation.mutationId);
      if (error) {
        throw new FourDError(error.retryable ? "network" : "validation", error.message, {
          details: {
            operation: `sync.push:${mutation.dataClass}`,
            retryable: error.retryable ?? false,
          },
        });
      }
      throw new FourDError(
        "unknown-outcome",
        `Sync provider did not report an outcome for ${mutation.mutationId}`,
        { details: { operation: "sync.push", retryable: false } },
      );
    },
  };
}

export class SyncEngine {
  private readonly store: OfflineStore;
  private readonly scope: () => OfflineScope | Partial<OfflineScope>;
  private readonly outbox: Outbox;
  private readonly cache?: OfflineCache;
  private readonly context: () => FourDAppContext;
  private readonly provider?: SyncProvider;
  private readonly supportsDeltaSync: boolean;
  private readonly now: () => Date;
  private readonly listeners = new Set<(state: SyncState) => void>();
  private state: SyncState;
  private syncFlight: Promise<SyncReport> | null = null;
  private readonly channel = "main";

  constructor(options: SyncEngineOptions) {
    this.store = options.store;
    this.scope = options.scope;
    this.outbox = options.outbox;
    this.cache = options.cache;
    this.context = options.context;
    this.provider = options.provider;
    this.supportsDeltaSync = options.supportsDeltaSync ?? false;
    this.now = options.now ?? (() => new Date());
    this.state = {
      syncing: false,
      pending: 0,
      deltaSyncSupported: this.supportsDeltaSync,
    };
  }

  private currentScope(): OfflineScope {
    return { ...emptyScope(), ...this.scope() } as OfflineScope;
  }

  getState(): SyncState {
    return { ...this.state };
  }

  subscribe(listener: (state: SyncState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch: Partial<SyncState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) {
      try {
        listener({ ...this.state });
      } catch {
        // ignore
      }
    }
  }

  async refreshPending(): Promise<number> {
    const pending = (await this.outbox.list("pending")).length;
    this.emit({ pending });
    return pending;
  }

  async sync(executor?: MutationExecutor): Promise<SyncReport> {
    if (this.syncFlight) return this.syncFlight;
    const flight = this.performSync(executor).finally(() => {
      this.syncFlight = null;
    });
    this.syncFlight = flight;
    return flight;
  }

  private async performSync(executor?: MutationExecutor): Promise<SyncReport> {
    this.emit({ syncing: true, lastError: undefined });
    try {
      const context = this.context();
      const effectiveExecutor =
        executor ?? (this.provider ? providerExecutor(this.provider, context) : undefined);
      if (!effectiveExecutor && (await this.outbox.list("pending")).length > 0) {
        throw new FourDError(
          "unsupported",
          "No mutation executor or sync provider is configured for pending mutations",
        );
      }
      const pushed: OutboxReplayReport = effectiveExecutor
        ? await this.outbox.replay(effectiveExecutor)
        : { attempted: 0, completed: 0, conflicts: 0, unknownOutcome: 0, blocked: 0, failures: [] };

      const pulled = {
        available: false,
        batches: 0,
        changes: 0,
        tombstones: 0,
        hasMore: false,
        cursor: undefined as unknown,
      };

      if (this.provider && this.supportsDeltaSync) {
        pulled.available = true;
        const scope = this.currentScope();
        let cursor = await this.store.transaction(async (tx) => tx.getCursor(scope, this.channel));
        let guard = 0;
        for (;;) {
          const batch: SyncBatch = await this.provider.pull({ cursor, context });
          const fetchedAt = this.now().toISOString();
          await this.store.transaction(async (tx) => {
            for (const change of batch.changes) {
              await tx.putEntity({
                applicationId: scope.applicationId,
                serverId: scope.serverId,
                userId: scope.userId || undefined,
                tenantId: scope.tenantId || undefined,
                dataClass: change.dataClass,
                entityKey: change.key,
                stamp: change.stamp,
                payload: change.entity,
                fetchedAt,
              });
            }
            for (const tombstone of batch.tombstones) {
              await tx.deleteEntity(scope.serverId, tombstone.dataClass, tombstone.key, scope);
            }
            await tx.setCursor(scope, this.channel, batch.cursor);
          });
          pulled.batches += 1;
          pulled.changes += batch.changes.length;
          pulled.tombstones += batch.tombstones.length;
          pulled.cursor = batch.cursor;
          cursor = batch.cursor;
          guard += 1;
          if (!batch.hasMore) break;
          if (guard > 1000) {
            throw new FourDError("protocol", "Delta sync did not terminate", {
              details: { operation: "sync.pull" },
            });
          }
        }
        pulled.hasMore = false;
      }

      const report: SyncReport = { pushed, pulled };
      const pending = (await this.outbox.list("pending")).length;
      this.emit({
        syncing: false,
        pending,
        lastSyncedAt: this.now().toISOString(),
        lastReport: report,
      });
      return report;
    } catch (error) {
      const serialized = serializeFourDError(
        isFourDError(error)
          ? error
          : new FourDError("protocol", error instanceof Error ? error.message : String(error)),
      );
      this.emit({ syncing: false, lastError: serialized });
      throw error;
    }
  }
}
