# Offline reads, outbox and synchronization

The offline layer is opt-in and framework-agnostic. It makes no assumption
that a 4D Server supports incremental synchronization, deletion feeds or
tombstones.

## Scope and isolation

Every cache entry, cursor, outbox mutation and attachment is isolated by:

```
applicationId / serverId / userId / tenantId
```

`OfflineScope` uses empty-string sentinels for anonymous user or tenant. The
SQL schema stores these as non-null `TEXT NOT NULL DEFAULT ''` columns, so
queries and uniqueness constraints behave consistently. Cache keys are built
from the normalized scope plus the data class and query options.

Never share a store scope between accounts when replaying. `Outbox` skips
mutations that do not match the current scope, and `ConflictManager` filters
its records by the current scope.

## SQL store and memory store

`MemoryOfflineStore` is used for tests and simple sessions. It implements
transaction snapshot semantics: a thrown callback rolls back all writes in that
transaction.

`SqlOfflineStore` works against a small `SqlDatabase` interface:

```ts
interface SqlDatabase {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly unknown[]): Promise<{ changes: number }>;
  all<T>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  get<T>(sql: string, params?: readonly unknown[]): Promise<T | null>;
  close(): Promise<void>;
}
```

The tables cover cached entities, cached selections, the outbox, cursors,
attachments and schema metadata. Migrations are idempotent and versioned.
On Expo, use `createExpoOfflineStore({ databaseName })` from `@4d/expo`; in Node
tests, the SQLite adapter is built in.

### Encryption and backups

SQLite is not encrypted by this package. On mobile, rely on OS full-disk
protection (for example Data Protection / file-based encryption) and consider
an encrypted database integration if the deployment requires it. Document
platform backup behavior: iCloud/Google auto-backup may include the SQLite file,
so user-scoped data and outbox contents must be considered before excluding or
including the database in backups.

## Read cache

`OfflineCache` stores successful query selections with:

- the normalized query options
- normalized scope
- fetched timestamp / TTL
- server selection metadata (`count`, `first`, `sent`, `__SENTINEL`, raw)

`cache.read()` returns either `{ hit: false, reason }` or
`{ hit: true, selection, fetchedAt, stale, source: "cache" }`. A stale hit is
still returned so the UI can show data while revalidating. The React
`useFourDQuery` hook supports:

- `network-only`
- `cache-first`
- `stale-while-revalidate`
- `offline-only`

Cache writes never assert that a partial page is the complete data set; the
stored server metadata (`count`, `sent`, `first`) is preserved.

## Durable outbox

`Outbox.enqueue()` accepts create/update/delete/function mutations, validates
locally and assigns a UUID-like mutation ID.

Local validation:

- `update` requires `__KEY` and numeric `__STAMP`
- class/entity functions are refused unless the application registers an
  explicit `isFunctionQueueSafe` allowlist
- attachments reference a queued mutation

Replay is strict and sequential:

1. mark the mutation `running` and increment attempt count
2. optionally run `beforeMutation` (for example attachment uploads)
3. execute through the injected executor (`createDataClassExecutor(client)` by
   default)
4. on success: mark `completed` and upsert the server entity into the cache
5. on failure: classify the status and stop replaying later mutations

Statuses: `pending`, `running`, `completed`, `conflict`, `unknown-outcome`,
`retryable-error`, `blocked`, `cancelled`. A failure that needs attention
blocks the queue until the application explicitly resolves it. There is no
hidden retry loop.

### Unknown outcomes

A timeout or network loss after a write starts is inherently ambiguous. The SDK
classifies it as `unknown-outcome` and the outbox preserves it. The application
must reconcile with the server (for example by checking a server request ID,
the entity's current stamp, or an idempotency key in an application function)
before retrying. Blind replay can duplicate a create.

### Conflicts

A 409 / stale-stamp response becomes a typed `conflict`. The outbox keeps the
local draft and `ConflictManager` can retain it with the server entity. There
is no automatic last-write-wins merge. Resolution is explicit:

- `server`: discard the local draft and record the server state
- `local`: create a new mutation explicitly (the manager never merges fields)

## Attachments

`AttachmentQueue` defers file uploads until the dependent mutation is replayed.
Attachments must finish uploading before the entity mutation, unless an
application-specific server contract supports atomic association. Failed
uploads mark the attachment failed. Local URI access, MIME type and size checks
are the caller's responsibility before enqueue/upload.

## Sync engine and optional provider

`SyncEngine.sync()` performs a push of pending outbox mutations and then an
optional provider pull. Without a provider, it reports
`deltaSyncSupported: false`. Nothing is assumed about server deltas.

The optional provider contract (see
[contracts/mobile-service/mobile-services.json](../contracts/mobile-service/mobile-services.json)):

```ts
interface SyncProvider {
  push(
    mutations: readonly OutboxMutation[],
    context: FourDAppContext,
  ): Promise<PushBatchResult>;
  pull(input: { cursor?: unknown; context: FourDAppContext }): Promise<SyncBatch>;
}
```

`SyncEngine` calls `pull` only when the application passes
`supportsDeltaSync: true`. A `SyncBatch` must list changes and tombstones
explicitly and report `hasMore`; a cursor is stored only after a successful
pull. If the server cannot provide delta semantics, return a full snapshot with
tombstones; the engine does not infer deletions from missing rows. This pull
method is not optional in the TypeScript interface, but it is never called
unless delta sync is explicitly enabled.

## Policy guidance

- Query cache: acceptable for conventional read-heavy lists; respect TTL and
  show stale/offline state in UI.
- Outbox: queue user writes, not background speculative writes.
- Unknown outcomes: reconcile before retry; never auto-retry creates.
- Conflict resolution: ask the user or apply a server-approved merge, then
  enqueue a new mutation.
- Clearing: logout/account switch should clear or export the previous scope's
  cache/outbox according to application policy.

## Verification status

The memory/SQL stores, scoped cache, transactional rollback, outbox
classification, strict ordering, attachment upload and conflict retention are
covered in `tests/unit/offline.test.ts` and the fake-server integration test.
Device SQLite locking/backup behavior and real-server sync are not verified
here.
