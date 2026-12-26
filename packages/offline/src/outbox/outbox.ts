import {
  FourDError,
  isFourDError,
  serializeFourDError,
  type DataClass,
  type Entity,
  type FourDClient,
  type OutboxMutation,
  type OutboxOperation,
} from "@4d/core";
import type { OfflineScope, OfflineStore } from "../types.js";
import { emptyScope } from "../types.js";

export interface EnqueueInput {
  operation: OutboxOperation;
  dataClass: string;
  payload: Record<string, unknown>;
  entityKey?: string;
  baseStamp?: number;
  functionName?: string;
  args?: unknown[];
  mutationId?: string;
}

export interface MutationExecutor {
  execute(mutation: OutboxMutation): Promise<{ result?: unknown; entity?: Entity<object> }>;
}

export interface OutboxFailure {
  mutationId: string;
  kind: string;
  message: string;
}

export interface OutboxReplayReport {
  attempted: number;
  completed: number;
  conflicts: number;
  unknownOutcome: number;
  blocked: number;
  failures: OutboxFailure[];
}

export interface OutboxOptions {
  store: OfflineStore;
  scope: () => OfflineScope | Partial<OfflineScope>;
  now?: () => Date;
  generateId?: () => string;
  /**
   * Class functions are not queueable unless the application explicitly
   * declares them queue-safe.
   */
  isFunctionQueueSafe?: (dataClass: string, functionName: string) => boolean;
  beforeMutation?: (mutation: OutboxMutation) => Promise<void>;
  /** Batch limit per replay call. */
  batchSize?: number;
}

function defaultId(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoObj?.randomUUID) return cryptoObj.randomUUID();
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isRetryable(error: FourDError): boolean {
  return error.details.retryable && (error.kind === "network" || error.kind === "http");
}

export class Outbox {
  private readonly store: OfflineStore;
  private readonly scope: () => OfflineScope | Partial<OfflineScope>;
  private readonly now: () => Date;
  private readonly generateId: () => string;
  private readonly isFunctionQueueSafe: (dataClass: string, functionName: string) => boolean;
  private readonly beforeMutation?: (mutation: OutboxMutation) => Promise<void>;
  private readonly batchSize: number;
  private replaying: Promise<OutboxReplayReport> | null = null;

  constructor(options: OutboxOptions) {
    this.store = options.store;
    this.scope = options.scope;
    this.now = options.now ?? (() => new Date());
    this.generateId = options.generateId ?? defaultId;
    this.isFunctionQueueSafe = options.isFunctionQueueSafe ?? (() => false);
    this.beforeMutation = options.beforeMutation;
    this.batchSize = options.batchSize ?? 50;
  }

  private currentScope(): OfflineScope {
    return { ...emptyScope(), ...this.scope() } as OfflineScope;
  }

  async enqueue(input: EnqueueInput): Promise<OutboxMutation> {
    if (input.operation === "class-function") {
      if (!input.functionName || !input.dataClass) {
        throw new FourDError("validation", "class-function mutations require dataClass and functionName");
      }
      if (!this.isFunctionQueueSafe(input.dataClass, input.functionName)) {
        throw new FourDError(
          "unsupported",
          `Class function ${input.dataClass}.${input.functionName} is not declared queue-safe`,
          { details: { operation: "outbox.enqueue" } },
        );
      }
    }
    if (input.operation === "update") {
      if (input.entityKey === undefined || input.baseStamp === undefined) {
        throw new FourDError("validation", "Offline update requires entityKey and baseStamp");
      }
    }
    if (input.operation === "delete" && input.entityKey === undefined) {
      throw new FourDError("validation", "Offline delete requires entityKey");
    }
    const scope = this.currentScope();
    const timestamp = this.now().toISOString();
    const mutation = await this.store.transaction(async (tx) => {
      const sequence = await tx.nextSequence(scope);
      const value: OutboxMutation = {
        mutationId: input.mutationId ?? this.generateId(),
        sequence,
        applicationId: scope.applicationId,
        serverId: scope.serverId,
        userId: scope.userId || undefined,
        tenantId: scope.tenantId || undefined,
        operation: input.operation,
        dataClass: input.dataClass,
        entityKey: input.entityKey,
        baseStamp: input.baseStamp,
        functionName: input.functionName,
        args: input.args,
        payload: input.payload,
        status: "pending",
        attemptCount: 0,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      await tx.enqueue(value);
      return value;
    });
    return mutation;
  }

  async list(status?: OutboxMutation["status"]): Promise<OutboxMutation[]> {
    const scope = this.currentScope();
    return this.store.transaction(async (tx) => tx.listMutations(scope, status));
  }

  async edit(mutationId: string, payload: Record<string, unknown>): Promise<void> {
    const scope = this.currentScope();
    await this.store.transaction(async (tx) => {
      const list = await tx.listMutations(scope);
      const existing = list.find((m) => m.mutationId === mutationId);
      if (!existing) throw new FourDError("not-found", `Unknown mutation ${mutationId}`);
      if (existing.status !== "pending" && existing.status !== "retryable-error") {
        throw new FourDError("validation", `Mutation ${mutationId} cannot be edited in status ${existing.status}`);
      }
      await tx.updateMutation(mutationId, {
        payload,
        status: "pending",
        updatedAt: this.now().toISOString(),
      });
    });
  }

  async cancel(mutationId: string): Promise<void> {
    const scope = this.currentScope();
    await this.store.transaction(async (tx) => {
      const list = await tx.listMutations(scope);
      const existing = list.find((m) => m.mutationId === mutationId);
      if (!existing) throw new FourDError("not-found", `Unknown mutation ${mutationId}`);
      if (existing.status !== "pending" && existing.status !== "retryable-error") {
        throw new FourDError("validation", `Mutation ${mutationId} cannot be cancelled in status ${existing.status}`);
      }
      await tx.updateMutation(mutationId, {
        status: "cancelled",
        updatedAt: this.now().toISOString(),
      });
    });
  }

  async retry(mutationId: string): Promise<void> {
    const scope = this.currentScope();
    await this.store.transaction(async (tx) => {
      const list = await tx.listMutations(scope);
      const existing = list.find((m) => m.mutationId === mutationId);
      if (!existing) throw new FourDError("not-found", `Unknown mutation ${mutationId}`);
      if (existing.status !== "retryable-error") {
        throw new FourDError(
          "validation",
          `Mutation ${mutationId} can only be retried from retryable-error (was ${existing.status})`,
        );
      }
      await tx.updateMutation(mutationId, {
        status: "pending",
        updatedAt: this.now().toISOString(),
      });
    });
  }

  replay(executor: MutationExecutor): Promise<OutboxReplayReport> {
    if (this.replaying) return this.replaying;
    const flight = this.performReplay(executor).finally(() => {
      this.replaying = null;
    });
    this.replaying = flight;
    return flight;
  }

  private async performReplay(executor: MutationExecutor): Promise<OutboxReplayReport> {
    const scope = this.currentScope();
    const report: OutboxReplayReport = {
      attempted: 0,
      completed: 0,
      conflicts: 0,
      unknownOutcome: 0,
      blocked: 0,
      failures: [],
    };
    for (;;) {
      const batch = await this.store.transaction(async (tx) => tx.nextPending(this.batchSize, scope));
      if (batch.length === 0) return report;
      for (const mutation of batch) {
        // Guard: never replay another user's/tenant's mutations.
        if (
          mutation.applicationId !== scope.applicationId ||
          mutation.serverId !== scope.serverId ||
          (mutation.userId ?? "") !== scope.userId ||
          (mutation.tenantId ?? "") !== scope.tenantId
        ) {
          continue;
        }
        report.attempted += 1;
        await this.store.transaction(async (tx) => {
          await tx.updateMutation(mutation.mutationId, {
            status: "running",
            attemptCount: mutation.attemptCount + 1,
            updatedAt: this.now().toISOString(),
          });
        });
        try {
          if (this.beforeMutation) await this.beforeMutation({ ...mutation, status: "running" });
          const outcome = await executor.execute(mutation);
          await this.store.transaction(async (tx) => {
            await tx.updateMutation(mutation.mutationId, {
              status: "completed",
              updatedAt: this.now().toISOString(),
            });
            const entity = outcome.entity;
            if (entity && (mutation.operation === "create" || mutation.operation === "update")) {
              await tx.putEntity({
                applicationId: scope.applicationId,
                serverId: scope.serverId,
                userId: scope.userId || undefined,
                tenantId: scope.tenantId || undefined,
                dataClass: mutation.dataClass,
                entityKey: String(entity.__KEY),
                stamp: typeof entity.__STAMP === "number" ? entity.__STAMP : undefined,
                payload: entity,
                fetchedAt: this.now().toISOString(),
              });
            }
          });
          report.completed += 1;
        } catch (error) {
          const normalized = isFourDError(error)
            ? error
            : new FourDError("unknown-outcome", error instanceof Error ? error.message : String(error), {
                cause: error,
              });
          let status: OutboxMutation["status"];
          if (normalized.kind === "conflict") {
            status = "conflict";
            report.conflicts += 1;
          } else if (normalized.kind === "unknown-outcome") {
            status = "unknown-outcome";
            report.unknownOutcome += 1;
          } else if (isRetryable(normalized)) {
            status = "retryable-error";
          } else if (normalized.kind === "aborted") {
            status = "pending";
          } else {
            status = "blocked";
            report.blocked += 1;
          }
          await this.store.transaction(async (tx) => {
            await tx.updateMutation(mutation.mutationId, {
              status,
              lastError: serializeFourDError(normalized),
              updatedAt: this.now().toISOString(),
            });
          });
          report.failures.push({
            mutationId: mutation.mutationId,
            kind: normalized.kind,
            message: normalized.message,
          });
          // Preserve strict ordering: never submit later mutations after a
          // failure that requires attention.
          return report;
        }
      }
    }
  }
}

/**
 * Executor that replays outbox mutations through a live FourDClient. It only
 * uses the documented mutation API and never retries on its own.
 */
export function createDataClassExecutor(client: FourDClient): MutationExecutor {
  return {
    async execute(mutation) {
      const dc = client.dataClass<Record<string, unknown>>(mutation.dataClass) as DataClass<
        Record<string, unknown>
      >;
      switch (mutation.operation) {
        case "create": {
          const entity = await dc.create(mutation.payload);
          return { result: entity, entity: entity as Entity<object> };
        }
        case "update": {
          if (mutation.entityKey === undefined || mutation.baseStamp === undefined) {
            throw new FourDError("validation", "Queued update is missing entityKey/baseStamp");
          }
          const entity = await dc.update(
            { __KEY: mutation.entityKey, __STAMP: mutation.baseStamp } as Pick<
              Entity<Record<string, unknown>>,
              "__KEY" | "__STAMP"
            >,
            mutation.payload,
          );
          return { result: entity, entity: entity as Entity<object> };
        }
        case "delete": {
          if (mutation.entityKey === undefined) {
            throw new FourDError("validation", "Queued delete is missing entityKey");
          }
          await dc.delete(mutation.entityKey);
          return {};
        }
        case "class-function": {
          if (!mutation.functionName) {
            throw new FourDError("validation", "Queued class-function is missing functionName");
          }
          const result = await dc.call(mutation.functionName, ...(mutation.args ?? []));
          return { result };
        }
        default:
          throw new FourDError("validation", `Unsupported outbox operation ${mutation.operation}`);
      }
    },
  };
}
