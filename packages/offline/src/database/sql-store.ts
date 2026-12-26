import type { CachedEntity, CachedQuery, OutboxMutation, OutboxStatus } from "@4d/core";
import type {
  OfflineScope,
  OfflineStore,
  OfflineTransaction,
  PendingAttachment,
} from "../types.js";
import { normalizeScope } from "./memory-store.js";

/** Minimal async SQL interface implemented by Expo SQLite and Node adapters. */
export interface SqlDatabase {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly unknown[]): Promise<{ changes: number }>;
  all<T = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<T | null>;
  close?(): Promise<void>;
}

const SCHEMA_VERSION = 1;

const MIGRATIONS: string[] = [
  `
  CREATE TABLE IF NOT EXISTS schema_version (
    version INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS cached_entities (
    application_id TEXT NOT NULL,
    server_id TEXT NOT NULL,
    user_id TEXT NOT NULL DEFAULT '',
    tenant_id TEXT NOT NULL DEFAULT '',
    data_class TEXT NOT NULL,
    entity_key TEXT NOT NULL,
    stamp INTEGER,
    payload_json TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (application_id, server_id, user_id, tenant_id, data_class, entity_key)
  );
  CREATE TABLE IF NOT EXISTS cached_queries (
    cache_key TEXT PRIMARY KEY,
    application_id TEXT NOT NULL,
    server_id TEXT NOT NULL,
    user_id TEXT NOT NULL DEFAULT '',
    tenant_id TEXT NOT NULL DEFAULT '',
    data_class TEXT NOT NULL,
    query_json TEXT NOT NULL,
    result_keys_json TEXT NOT NULL,
    response_meta_json TEXT,
    fetched_at TEXT NOT NULL,
    expires_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_cached_queries_scope
    ON cached_queries(application_id, server_id, user_id, tenant_id);
  CREATE TABLE IF NOT EXISTS mutation_outbox (
    mutation_id TEXT PRIMARY KEY,
    application_id TEXT NOT NULL,
    server_id TEXT NOT NULL,
    user_id TEXT NOT NULL DEFAULT '',
    tenant_id TEXT NOT NULL DEFAULT '',
    sequence_no INTEGER NOT NULL,
    operation TEXT NOT NULL,
    data_class TEXT NOT NULL,
    entity_key TEXT,
    base_stamp INTEGER,
    function_name TEXT,
    args_json TEXT,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_error_json TEXT,
    UNIQUE(application_id, server_id, user_id, tenant_id, sequence_no)
  );
  CREATE INDEX IF NOT EXISTS idx_mutation_outbox_pending
    ON mutation_outbox(application_id, server_id, user_id, tenant_id, status, sequence_no);
  CREATE TABLE IF NOT EXISTS sync_cursors (
    application_id TEXT NOT NULL,
    server_id TEXT NOT NULL,
    user_id TEXT NOT NULL DEFAULT '',
    tenant_id TEXT NOT NULL DEFAULT '',
    channel TEXT NOT NULL,
    cursor_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (application_id, server_id, user_id, tenant_id, channel)
  );
  CREATE TABLE IF NOT EXISTS pending_attachments (
    attachment_id TEXT PRIMARY KEY,
    mutation_id TEXT NOT NULL,
    local_uri TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_name TEXT,
    kind TEXT NOT NULL DEFAULT 'binary',
    status TEXT NOT NULL,
    uploaded_id TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (mutation_id) REFERENCES mutation_outbox(mutation_id) ON DELETE CASCADE
  );
  `
];

interface EntityRow {
  application_id: string;
  server_id: string;
  user_id: string;
  tenant_id: string;
  data_class: string;
  entity_key: string;
  stamp: number | null;
  payload_json: string;
  fetched_at: string;
}

interface QueryRow {
  cache_key: string;
  application_id: string;
  server_id: string;
  user_id: string;
  tenant_id: string;
  data_class: string;
  query_json: string;
  result_keys_json: string;
  response_meta_json: string | null;
  fetched_at: string;
  expires_at: string | null;
}

interface MutationRow {
  mutation_id: string;
  application_id: string;
  server_id: string;
  user_id: string;
  tenant_id: string;
  sequence_no: number;
  operation: string;
  data_class: string;
  entity_key: string | null;
  base_stamp: number | null;
  function_name: string | null;
  args_json: string | null;
  payload_json: string;
  status: string;
  attempt_count: number;
  created_at: string;
  updated_at: string;
  last_error_json: string | null;
}

interface AttachmentRow {
  attachment_id: string;
  mutation_id: string;
  local_uri: string;
  mime_type: string;
  file_name: string | null;
  kind: string;
  status: string;
  uploaded_id: string | null;
  created_at: string;
}

function parseJson<T>(text: string | null | undefined, fallback: T): T {
  if (text === null || text === undefined) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export class SqlOfflineStore implements OfflineStore {
  private readonly db: SqlDatabase;
  private readonly defaults: Partial<OfflineScope>;
  private readonly migrationPromise: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private initialized = false;

  constructor(db: SqlDatabase, options: { defaultScope?: Partial<OfflineScope> } = {}) {
    this.db = db;
    this.defaults = options.defaultScope ?? {};
  }

  private scope(scope?: Partial<OfflineScope>): OfflineScope {
    return normalizeScope({ ...this.defaults, ...scope });
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    void this.migrationPromise;
    await this.db.exec("PRAGMA foreign_keys = ON;");
    await this.db.exec(MIGRATIONS[0]);
    const row = await this.db.get<{ version: number }>(
      "SELECT version FROM schema_version ORDER BY version DESC LIMIT 1",
    );
    if (!row) {
      await this.db.run("INSERT INTO schema_version (version) VALUES (?)", [SCHEMA_VERSION]);
    }
    this.initialized = true;
  }

  async close(): Promise<void> {
    await this.db.close?.();
  }

  async transaction<T>(fn: (tx: OfflineTransaction) => Promise<T>): Promise<T> {
    if (!this.initialized) await this.initialize();
    const run = this.queue.then(async () => {
      await this.db.exec("BEGIN IMMEDIATE;");
      try {
        const result = await fn(this.transactionObject());
        await this.db.exec("COMMIT;");
        return result;
      } catch (error) {
        await this.db.exec("ROLLBACK;");
        throw error;
      }
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private transactionObject(): OfflineTransaction {
    const db = this.db;
    const scope = (s?: Partial<OfflineScope>) => this.scope(s);
    return {
      async getEntity(serverId, dataClass, key, s) {
        const sc = scope({ ...s, serverId });
        const row = await db.get<EntityRow>(
          `SELECT * FROM cached_entities
           WHERE application_id = ? AND server_id = ? AND user_id = ? AND tenant_id = ?
             AND data_class = ? AND entity_key = ?`,
          [sc.applicationId, sc.serverId, sc.userId, sc.tenantId, dataClass, key],
        );
        return row ? rowToEntity(row) : null;
      },
      async putEntity(record) {
        await db.run(
          `INSERT INTO cached_entities
             (application_id, server_id, user_id, tenant_id, data_class, entity_key, stamp, payload_json, fetched_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(application_id, server_id, user_id, tenant_id, data_class, entity_key)
           DO UPDATE SET stamp = excluded.stamp, payload_json = excluded.payload_json, fetched_at = excluded.fetched_at`,
          [
            record.applicationId,
            record.serverId,
            record.userId ?? "",
            record.tenantId ?? "",
            record.dataClass,
            record.entityKey,
            record.stamp ?? null,
            JSON.stringify(record.payload),
            record.fetchedAt,
          ],
        );
      },
      async deleteEntity(serverId, dataClass, key, s) {
        const sc = scope({ ...s, serverId });
        await db.run(
          `DELETE FROM cached_entities
           WHERE application_id = ? AND server_id = ? AND user_id = ? AND tenant_id = ?
             AND data_class = ? AND entity_key = ?`,
          [sc.applicationId, sc.serverId, sc.userId, sc.tenantId, dataClass, key],
        );
      },
      async putQuery(record) {
        await db.run(
          `INSERT INTO cached_queries
             (cache_key, application_id, server_id, user_id, tenant_id, data_class,
              query_json, result_keys_json, response_meta_json, fetched_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(cache_key) DO UPDATE SET
             query_json = excluded.query_json,
             result_keys_json = excluded.result_keys_json,
             response_meta_json = excluded.response_meta_json,
             fetched_at = excluded.fetched_at,
             expires_at = excluded.expires_at`,
          [
            record.cacheKey,
            record.applicationId,
            record.serverId,
            record.userId ?? "",
            record.tenantId ?? "",
            record.dataClass,
            JSON.stringify(record.query ?? null),
            JSON.stringify(record.resultKeys),
            record.responseMeta === undefined ? null : JSON.stringify(record.responseMeta),
            record.fetchedAt,
            record.expiresAt ?? null,
          ],
        );
      },
      async getQuery(cacheKey) {
        const row = await db.get<QueryRow>("SELECT * FROM cached_queries WHERE cache_key = ?", [
          cacheKey,
        ]);
        return row ? rowToQuery(row) : null;
      },
      async deleteQuery(cacheKey) {
        await db.run("DELETE FROM cached_queries WHERE cache_key = ?", [cacheKey]);
      },
      async enqueue(mutation) {
        await db.run(
          `INSERT INTO mutation_outbox
             (mutation_id, application_id, server_id, user_id, tenant_id, sequence_no,
              operation, data_class, entity_key, base_stamp, function_name, args_json,
              payload_json, status, attempt_count, created_at, updated_at, last_error_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            mutation.mutationId,
            mutation.applicationId,
            mutation.serverId,
            mutation.userId ?? "",
            mutation.tenantId ?? "",
            mutation.sequence,
            mutation.operation,
            mutation.dataClass,
            mutation.entityKey ?? null,
            mutation.baseStamp ?? null,
            mutation.functionName ?? null,
            mutation.args === undefined ? null : JSON.stringify(mutation.args),
            JSON.stringify(mutation.payload),
            mutation.status,
            mutation.attemptCount,
            mutation.createdAt,
            mutation.updatedAt,
            mutation.lastError === undefined ? null : JSON.stringify(mutation.lastError),
          ],
        );
      },
      async nextPending(limit, s) {
        const sc = scope(s);
        const rows = await db.all<MutationRow>(
          `SELECT * FROM mutation_outbox
           WHERE application_id = ? AND server_id = ? AND user_id = ? AND tenant_id = ?
             AND status = 'pending'
           ORDER BY sequence_no ASC LIMIT ?`,
          [sc.applicationId, sc.serverId, sc.userId, sc.tenantId, limit],
        );
        return rows.map(rowToMutation);
      },
      async listMutations(s, status) {
        const sc = scope(s);
        const params: unknown[] = [sc.applicationId, sc.serverId, sc.userId, sc.tenantId];
        let sql = `SELECT * FROM mutation_outbox
           WHERE application_id = ? AND server_id = ? AND user_id = ? AND tenant_id = ?`;
        if (status) {
          sql += " AND status = ?";
          params.push(status);
        }
        sql += " ORDER BY sequence_no ASC";
        const rows = await db.all<MutationRow>(sql, params);
        return rows.map(rowToMutation);
      },
      async updateMutation(id, patch) {
        const existing = await db.get<MutationRow>(
          "SELECT * FROM mutation_outbox WHERE mutation_id = ?",
          [id],
        );
        if (!existing) throw new Error(`Unknown mutation ${id}`);
        const merged = { ...rowToMutation(existing), ...patch, mutationId: id };
        await db.run(
          `UPDATE mutation_outbox SET
             status = ?, attempt_count = ?, updated_at = ?, entity_key = ?, base_stamp = ?,
             payload_json = ?, last_error_json = ?, args_json = ?, function_name = ?,
             operation = ?, data_class = ?
           WHERE mutation_id = ?`,
          [
            merged.status,
            merged.attemptCount,
            merged.updatedAt,
            merged.entityKey ?? null,
            merged.baseStamp ?? null,
            JSON.stringify(merged.payload),
            merged.lastError === undefined ? null : JSON.stringify(merged.lastError),
            merged.args === undefined ? null : JSON.stringify(merged.args),
            merged.functionName ?? null,
            merged.operation,
            merged.dataClass,
            id,
          ],
        );
      },
      async nextSequence(s) {
        const sc = scope(s);
        const row = await db.get<{ max_seq: number | null }>(
          `SELECT MAX(sequence_no) AS max_seq FROM mutation_outbox
           WHERE application_id = ? AND server_id = ? AND user_id = ? AND tenant_id = ?`,
          [sc.applicationId, sc.serverId, sc.userId, sc.tenantId],
        );
        return (row?.max_seq ?? 0) + 1;
      },
      async putAttachment(attachment) {
        await db.run(
          `INSERT INTO pending_attachments
             (attachment_id, mutation_id, local_uri, mime_type, file_name, kind, status, uploaded_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(attachment_id) DO UPDATE SET
             status = excluded.status, uploaded_id = excluded.uploaded_id`,
          [
            attachment.attachmentId,
            attachment.mutationId,
            attachment.localUri,
            attachment.mimeType,
            attachment.fileName ?? null,
            attachment.kind,
            attachment.status,
            attachment.uploadedId ?? null,
            attachment.createdAt,
          ],
        );
      },
      async getAttachmentsForMutation(mutationId) {
        const rows = await db.all<AttachmentRow>(
          "SELECT * FROM pending_attachments WHERE mutation_id = ? ORDER BY created_at ASC",
          [mutationId],
        );
        return rows.map(rowToAttachment);
      },
      async updateAttachment(id, patch) {
        const existing = await db.get<AttachmentRow>(
          "SELECT * FROM pending_attachments WHERE attachment_id = ?",
          [id],
        );
        if (!existing) throw new Error(`Unknown attachment ${id}`);
        const merged = { ...rowToAttachment(existing), ...patch, attachmentId: id };
        await db.run(
          `UPDATE pending_attachments SET status = ?, uploaded_id = ?, local_uri = ?, mime_type = ? WHERE attachment_id = ?`,
          [merged.status, merged.uploadedId ?? null, merged.localUri, merged.mimeType, id],
        );
      },
      async getCursor(s, channel) {
        const sc = scope(s);
        const row = await db.get<{ cursor_json: string }>(
          `SELECT cursor_json FROM sync_cursors
           WHERE application_id = ? AND server_id = ? AND user_id = ? AND tenant_id = ? AND channel = ?`,
          [sc.applicationId, sc.serverId, sc.userId, sc.tenantId, channel],
        );
        return row ? parseJson<unknown>(row.cursor_json, undefined) : undefined;
      },
      async setCursor(s, channel, cursor) {
        const sc = scope(s);
        await db.run(
          `INSERT INTO sync_cursors
             (application_id, server_id, user_id, tenant_id, channel, cursor_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(application_id, server_id, user_id, tenant_id, channel)
           DO UPDATE SET cursor_json = excluded.cursor_json, updated_at = excluded.updated_at`,
          [
            sc.applicationId,
            sc.serverId,
            sc.userId,
            sc.tenantId,
            channel,
            JSON.stringify(cursor ?? null),
            new Date().toISOString(),
          ],
        );
      },
      async deleteScope(s) {
        const sc = scope(s);
        const params = [sc.applicationId, sc.serverId, sc.userId, sc.tenantId];
        await db.run(
          `DELETE FROM pending_attachments WHERE mutation_id IN (
             SELECT mutation_id FROM mutation_outbox
             WHERE application_id = ? AND server_id = ? AND user_id = ? AND tenant_id = ?)`,
          params,
        );
        await db.run(
          `DELETE FROM mutation_outbox WHERE application_id = ? AND server_id = ? AND user_id = ? AND tenant_id = ?`,
          params,
        );
        await db.run(
          `DELETE FROM cached_entities WHERE application_id = ? AND server_id = ? AND user_id = ? AND tenant_id = ?`,
          params,
        );
        await db.run(
          `DELETE FROM cached_queries WHERE application_id = ? AND server_id = ? AND user_id = ? AND tenant_id = ?`,
          params,
        );
        await db.run(
          `DELETE FROM sync_cursors WHERE application_id = ? AND server_id = ? AND user_id = ? AND tenant_id = ?`,
          params,
        );
      },
    };
  }
}

function rowToEntity(row: EntityRow): CachedEntity {
  return {
    applicationId: row.application_id,
    serverId: row.server_id,
    userId: row.user_id || undefined,
    tenantId: row.tenant_id || undefined,
    dataClass: row.data_class,
    entityKey: row.entity_key,
    stamp: row.stamp ?? undefined,
    payload: parseJson<unknown>(row.payload_json, null),
    fetchedAt: row.fetched_at,
  };
}

function rowToQuery(row: QueryRow): CachedQuery {
  return {
    cacheKey: row.cache_key,
    applicationId: row.application_id,
    serverId: row.server_id,
    userId: row.user_id || undefined,
    tenantId: row.tenant_id || undefined,
    dataClass: row.data_class,
    query: parseJson<unknown>(row.query_json, null),
    resultKeys: parseJson<string[]>(row.result_keys_json, []),
    responseMeta: parseJson<unknown>(row.response_meta_json, undefined),
    fetchedAt: row.fetched_at,
    expiresAt: row.expires_at ?? undefined,
  };
}

function rowToMutation(row: MutationRow): OutboxMutation {
  return {
    mutationId: row.mutation_id,
    sequence: row.sequence_no,
    applicationId: row.application_id,
    serverId: row.server_id,
    userId: row.user_id || undefined,
    tenantId: row.tenant_id || undefined,
    operation: row.operation as OutboxMutation["operation"],
    dataClass: row.data_class,
    entityKey: row.entity_key ?? undefined,
    baseStamp: row.base_stamp ?? undefined,
    functionName: row.function_name ?? undefined,
    args: parseJson<unknown[] | undefined>(row.args_json, undefined),
    payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
    status: row.status as OutboxStatus,
    attemptCount: row.attempt_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastError: parseJson<OutboxMutation["lastError"]>(row.last_error_json, undefined),
  };
}

function rowToAttachment(row: AttachmentRow): PendingAttachment {
  return {
    attachmentId: row.attachment_id,
    mutationId: row.mutation_id,
    localUri: row.local_uri,
    mimeType: row.mime_type,
    fileName: row.file_name ?? undefined,
    kind: row.kind === "image" ? "image" : "binary",
    status: row.status as PendingAttachment["status"],
    uploadedId: row.uploaded_id ?? undefined,
    createdAt: row.created_at,
  };
}
