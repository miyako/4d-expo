import type {
  CachedEntity,
  CachedQuery,
  OutboxMutation,
  OutboxOperation,
  OutboxStatus,
} from "@4d/core";

export type { CachedEntity, CachedQuery, OutboxMutation, OutboxOperation, OutboxStatus };

/** Non-null scope values; empty string is the sentinel for anonymous scopes. */
export interface OfflineScope {
  applicationId: string;
  serverId: string;
  userId: string;
  tenantId: string;
}

export interface PendingAttachment {
  attachmentId: string;
  mutationId: string;
  localUri: string;
  mimeType: string;
  fileName?: string;
  kind: "image" | "binary";
  status: "pending" | "uploading" | "uploaded" | "failed";
  uploadedId?: string;
  createdAt: string;
}

export interface OfflineTransaction {
  getEntity(
    serverId: string,
    dataClass: string,
    key: string,
    scope?: Partial<OfflineScope>,
  ): Promise<CachedEntity | null>;
  putEntity(record: CachedEntity): Promise<void>;
  deleteEntity(
    serverId: string,
    dataClass: string,
    key: string,
    scope?: Partial<OfflineScope>,
  ): Promise<void>;
  putQuery(record: CachedQuery): Promise<void>;
  getQuery(cacheKey: string): Promise<CachedQuery | null>;
  deleteQuery(cacheKey: string): Promise<void>;
  enqueue(mutation: OutboxMutation): Promise<void>;
  nextPending(limit: number, scope?: OfflineScope): Promise<OutboxMutation[]>;
  listMutations(scope?: OfflineScope, status?: OutboxStatus): Promise<OutboxMutation[]>;
  updateMutation(id: string, patch: Partial<OutboxMutation>): Promise<void>;
  nextSequence(scope: OfflineScope): Promise<number>;
  putAttachment(attachment: PendingAttachment): Promise<void>;
  getAttachmentsForMutation(mutationId: string): Promise<PendingAttachment[]>;
  updateAttachment(id: string, patch: Partial<PendingAttachment>): Promise<void>;
  getCursor(scope: OfflineScope, channel: string): Promise<unknown | undefined>;
  setCursor(scope: OfflineScope, channel: string, cursor: unknown): Promise<void>;
  deleteScope(scope: OfflineScope): Promise<void>;
}

export interface OfflineStore {
  initialize(): Promise<void>;
  transaction<T>(fn: (tx: OfflineTransaction) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  /** Scope applied by helper methods. */
  readonly defaultScope?: OfflineScope;
}

export function emptyScope(applicationId = "", serverId = ""): OfflineScope {
  return { applicationId, serverId, userId: "", tenantId: "" };
}
