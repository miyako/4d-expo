import type { OutboxMutation } from "@4d/core";
import type { OfflineScope, OfflineStore } from "../types.js";

export interface ConflictRecord {
  mutationId: string;
  scope: OfflineScope;
  localDraft: Record<string, unknown>;
  serverEntity?: unknown;
  detectedAt: string;
  resolved?: { choice: "local" | "server"; resolvedAt: string };
}

/** Tracks stale-stamp conflicts and retains the local draft for resolution. */
export class ConflictManager {
  private readonly store: OfflineStore;
  private readonly scope: () => OfflineScope;
  private readonly records = new Map<string, ConflictRecord>();
  private readonly now: () => Date;

  constructor(options: {
    store: OfflineStore;
    scope: () => OfflineScope;
    now?: () => Date;
  }) {
    this.store = options.store;
    this.scope = options.scope;
    this.now = options.now ?? (() => new Date());
  }

  /** Record a conflict discovered from an outbox mutation plus the current server entity. */
  async record(mutation: OutboxMutation, serverEntity?: unknown): Promise<ConflictRecord> {
    const record: ConflictRecord = {
      mutationId: mutation.mutationId,
      scope: {
        applicationId: mutation.applicationId,
        serverId: mutation.serverId,
        userId: mutation.userId ?? "",
        tenantId: mutation.tenantId ?? "",
      },
      localDraft: mutation.payload,
      serverEntity,
      detectedAt: this.now().toISOString(),
    };
    this.records.set(mutation.mutationId, record);
    return record;
  }

  list(): ConflictRecord[] {
    return [...this.records.values()].filter(
      (r) =>
        r.scope.applicationId === this.scope().applicationId &&
        r.scope.serverId === this.scope().serverId &&
        r.scope.userId === this.scope().userId &&
        r.scope.tenantId === this.scope().tenantId,
    );
  }

  get(mutationId: string): ConflictRecord | undefined {
    return this.records.get(mutationId);
  }

  /**
   * Resolve a conflict. `server` discards the local draft and records the
   * resolution; `local` requires the application to create a new mutation
   * explicitly after resolution (no automatic field merge).
   */
  resolve(mutationId: string, choice: "local" | "server"): ConflictRecord {
    const record = this.records.get(mutationId);
    if (!record) throw new Error(`Unknown conflict ${mutationId}`);
    record.resolved = { choice, resolvedAt: this.now().toISOString() };
    this.records.set(mutationId, record);
    return record;
  }

  async clearScope(): Promise<void> {
    const scope = this.scope();
    for (const [id, record] of this.records) {
      if (
        record.scope.applicationId === scope.applicationId &&
        record.scope.serverId === scope.serverId &&
        record.scope.userId === scope.userId &&
        record.scope.tenantId === scope.tenantId
      ) {
        this.records.delete(id);
      }
    }
    void this.store;
  }
}
