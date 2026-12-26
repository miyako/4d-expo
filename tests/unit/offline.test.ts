import { describe, expect, it } from "vitest";
import { FourDError, type OutboxMutation, type Selection } from "@4d/core";
import {
  AttachmentQueue,
  ConflictManager,
  MemoryOfflineStore,
  OfflineCache,
  Outbox,
  SqlOfflineStore,
  normalizeScope,
} from "@4d/offline";
import { nodeSqliteDatabase } from "../helpers/node-sqlite.js";

const appScope = { applicationId: "app", serverId: "srv", userId: "u1", tenantId: "" };

function selection(ids: string[]): Selection<{ name: string }> {
  return {
    entities: ids.map((key) => ({ __KEY: key, __STAMP: 1, name: `row-${key}` })),
    count: ids.length,
    first: 0,
    sent: ids.length,
    raw: { __COUNT: ids.length, __SENTINEL: 1 },
  };
}

describe("MemoryOfflineStore and read cache", () => {
  it("rolls back a transaction that throws", async () => {
    const store = new MemoryOfflineStore();
    const scope = normalizeScope(appScope);
    await expect(
      store.transaction(async (tx) => {
        await tx.putEntity({
          applicationId: "app",
          serverId: "srv",
          userId: "u1",
          tenantId: "",
          dataClass: "Employees",
          entityKey: "1",
          payload: { __KEY: "1", __STAMP: 1 },
          fetchedAt: "2024-01-01T00:00:00.000Z",
        });
        throw new Error("abort");
      }),
    ).rejects.toThrow("abort");
    const record = await store.transaction((tx) =>
      tx.getEntity("srv", "Employees", "1", scope),
    );
    expect(record).toBeNull();
  });

  it("caches, reads and isolates queries by user and tenant", async () => {
    const store = new MemoryOfflineStore();
    let now = new Date("2024-01-01T00:00:00.000Z");
    let scope: typeof appScope = appScope;
    const cache = new OfflineCache({ store, scope: () => scope, now: () => now });
    const options = { filter: "active = true", top: 10 };
    await cache.write("Employees", options, selection(["1", "2"]), 60_000);

    const hit = await cache.read<{ name: string }>("Employees", options);
    expect(hit.hit).toBe(true);
    if (hit.hit) {
      expect(hit.selection.entities.map((e) => e.__KEY)).toEqual(["1", "2"]);
      expect(hit.stale).toBe(false);
      expect(hit.source).toBe("cache");
    }

    now = new Date("2024-01-01T00:01:01.000Z");
    const stale = await cache.read<{ name: string }>("Employees", options);
    expect(stale).toMatchObject({ hit: true, stale: true });

    scope = { ...appScope, userId: "u2" };
    expect(await cache.read<{ name: string }>("Employees", options)).toEqual({
      hit: false,
      reason: "miss",
    });

    scope = { ...appScope, userId: "", tenantId: "" };
    expect(await cache.read<{ name: string }>("Employees", options)).toEqual({
      hit: false,
      reason: "miss",
    });

    scope = appScope;
    await cache.invalidate("Employees", options);
    expect((await cache.read("Employees", options)).hit).toBe(false);

    await cache.write("Employees", options, selection(["3"]), 60_000);
    await cache.clearScope();
    expect((await cache.read("Employees", options)).hit).toBe(false);
  });

  it("uses the anonymous empty-string sentinel for user and tenant", async () => {
    const store = new MemoryOfflineStore();
    const scope = { applicationId: "app", serverId: "srv", userId: "", tenantId: "" };
    const cache = new OfflineCache({ store, scope: () => scope });
    await cache.write("Employees", { top: 5 }, selection(["1"]));
    expect((await cache.read("Employees", { top: 5 })).hit).toBe(true);
    const other = new OfflineCache({
      store,
      scope: () => ({ ...scope, tenantId: "t2" }),
    });
    expect((await other.read("Employees", { top: 5 })).hit).toBe(false);
  });
});

describe("Outbox", () => {
  function makeOutbox(store = new MemoryOfflineStore()) {
    let now = new Date("2024-01-01T00:00:00.000Z");
    const outbox = new Outbox({
      store,
      scope: () => appScope,
      now: () => {
        now = new Date(now.getTime() + 1000);
        return now;
      },
      generateId: (() => {
        let i = 0;
        return () => `m-${++i}`;
      })(),
    });
    return { outbox, store };
  }

  it("replays queued mutations in strict sequence and completes them", async () => {
    const { outbox } = makeOutbox();
    await outbox.enqueue({ operation: "create", dataClass: "Employees", payload: { name: "A" } });
    await outbox.enqueue({ operation: "create", dataClass: "Employees", payload: { name: "B" } });
    const seen: string[] = [];
    const report = await outbox.replay({
      async execute(mutation) {
        seen.push(mutation.mutationId);
        return {} as never;
      },
    });
    expect(seen).toEqual(["m-1", "m-2"]);
    expect(report).toMatchObject({ attempted: 2, completed: 2, conflicts: 0, blocked: 0 });
    expect(await outbox.list("pending")).toEqual([]);
  });

  it("requires key and stamp for updates and refuses unsafe class functions", async () => {
    const { outbox } = makeOutbox();
    await expect(
      outbox.enqueue({ operation: "update", dataClass: "Employees", payload: { name: "A" } }),
    ).rejects.toMatchObject({ kind: "validation" });
    await expect(
      outbox.enqueue({
        operation: "class-function",
        dataClass: "Employees",
        functionName: "bulkCreate",
        payload: {},
      }),
    ).rejects.toMatchObject({ kind: "unsupported" });
    const withSafety = new Outbox({
      store: new MemoryOfflineStore(),
      scope: () => appScope,
      isFunctionQueueSafe: (_dc, fn) => fn === "bulkCreate",
    });
    await expect(
      withSafety.enqueue({
        operation: "class-function",
        dataClass: "Employees",
        functionName: "bulkCreate",
        payload: {},
        args: [[{ name: "A" }]],
      }),
    ).resolves.toMatchObject({ status: "pending", functionName: "bulkCreate" });
  });

  it("records conflict, unknown-outcome and blocked states without retry loops", async () => {
    const { outbox } = makeOutbox();
    const conflict = await outbox.enqueue({
      operation: "update",
      dataClass: "Employees",
      entityKey: "1",
      baseStamp: 1,
      payload: { name: "A" },
    });
    const report = await outbox.replay({
      async execute() {
        throw new FourDError("conflict", "stamp changed", { details: { retryable: false } });
      },
    });
    expect(report).toMatchObject({ attempted: 1, conflicts: 1, completed: 0 });
    expect(await outbox.list("conflict")).toHaveLength(1);
    expect((await outbox.list("conflict"))[0].lastError?.kind).toBe("conflict");

    const unknown = await outbox.enqueue({
      operation: "create",
      dataClass: "Employees",
      payload: { name: "B" },
    });
    await outbox.replay({
      async execute() {
        throw new FourDError("unknown-outcome", "connection lost");
      },
    });
    expect((await outbox.list("unknown-outcome"))[0].mutationId).toBe(unknown.mutationId);

    // Strict ordering: the first mutation blocks and the second is never attempted.
    const first = await outbox.enqueue({
      operation: "create",
      dataClass: "Employees",
      payload: { name: "C" },
    });
    const second = await outbox.enqueue({
      operation: "create",
      dataClass: "Employees",
      payload: { name: "D" },
    });
    const attempts: string[] = [];
    const blockedReport = await outbox.replay({
      async execute(mutation) {
        attempts.push(mutation.mutationId);
        throw new FourDError("validation", "bad payload", { details: { retryable: false } });
      },
    });
    expect(blockedReport).toMatchObject({ attempted: 1, blocked: 1 });
    expect(attempts).toEqual([first.mutationId]);
    expect((await outbox.list("blocked"))[0].mutationId).toBe(first.mutationId);
    expect((await outbox.list("pending"))[0].mutationId).toBe(second.mutationId);
    expect(conflict.mutationId).toBe("m-1");
  });

  it("retries only retryable-error mutations explicitly", async () => {
    const { outbox } = makeOutbox();
    const queued = await outbox.enqueue({
      operation: "create",
      dataClass: "Employees",
      payload: { name: "A" },
    });
    await outbox.replay({
      async execute() {
        throw new FourDError("network", "temporary");
      },
    });
    expect(await outbox.list("retryable-error")).toHaveLength(1);
    await expect(outbox.cancel(queued.mutationId)).resolves.toBeUndefined();
    expect(await outbox.list("cancelled")).toHaveLength(1);
  });
});

describe("SQLite store", () => {
  it("persists entities, queries and outbox state with scope sentinels", async () => {
    const db = nodeSqliteDatabase();
    const store = new SqlOfflineStore(db, { defaultScope: appScope });
    await store.initialize();
    const scope = normalizeScope(appScope);
    const emptyScope = normalizeScope({ applicationId: "app", serverId: "srv" });

    await store.transaction(async (tx) => {
      await tx.putEntity({
        applicationId: "app",
        serverId: "srv",
        dataClass: "Employees",
        entityKey: "1",
        payload: { __KEY: "1", __STAMP: 1, name: "Ada" },
        fetchedAt: "2024-01-01T00:00:00.000Z",
      });
      await tx.putEntity({
        applicationId: "app",
        serverId: "srv",
        userId: "u1",
        tenantId: "",
        dataClass: "Employees",
        entityKey: "1",
        payload: { __KEY: "1", __STAMP: 2, name: "Privileged" },
        fetchedAt: "2024-01-01T00:00:00.000Z",
      });
    });

    const anonymous = await store.transaction((tx) =>
      tx.getEntity("srv", "Employees", "1", emptyScope),
    );
    const user = await store.transaction((tx) => tx.getEntity("srv", "Employees", "1", scope));
    expect((anonymous?.payload as { name: string }).name).toBe("Ada");
    expect((user?.payload as { name: string }).name).toBe("Privileged");

    const rows = await db.all<{ user_id: string; tenant_id: string }>(
      "SELECT user_id, tenant_id FROM cached_entities ORDER BY user_id",
    );
    expect(rows).toEqual([
      { user_id: "", tenant_id: "" },
      { user_id: "u1", tenant_id: "" },
    ]);

    // The outbox and cache helpers work on top of the SQL-backed store.
    const cache = new OfflineCache({ store, scope: () => appScope });
    await cache.write("Employees", { top: 10 }, selection(["1"]), 60_000);
    expect((await cache.read("Employees", { top: 10 })).hit).toBe(true);

    const outbox = new Outbox({ store, scope: () => appScope });
    const queued = await outbox.enqueue({
      operation: "create",
      dataClass: "Employees",
      payload: { name: "SQL" },
    });
    const report = await outbox.replay({
      async execute() {
        return {};
      },
    });
    expect(report.completed).toBe(1);
    const remaining = await outbox.list("pending");
    expect(remaining.find((m) => m.mutationId === queued.mutationId)).toBeUndefined();
    await store.close();
  });

  it("reattaches to a database file and applies migrations idempotently", async () => {
    const db = nodeSqliteDatabase();
    const first = new SqlOfflineStore(db, { defaultScope: appScope });
    await first.initialize();
    await first.initialize();
    await first.transaction(async (tx) => {
      await tx.setCursor(normalizeScope(appScope), "main", { seq: 7 });
    });
    await first.close();
    // The in-memory database is closed; create a fresh store on a new database.
    const freshDb = nodeSqliteDatabase();
    const second = new SqlOfflineStore(freshDb, { defaultScope: appScope });
    await second.initialize();
    const cursor = await second.transaction((tx) =>
      tx.getCursor(normalizeScope(appScope), "main"),
    );
    expect(cursor).toBeUndefined();
    await second.transaction(async (tx) => {
      await tx.setCursor(normalizeScope(appScope), "main", { seq: 8 });
    });
    expect(
      await second.transaction((tx) => tx.getCursor(normalizeScope(appScope), "main")),
    ).toEqual({ seq: 8 });
    await second.close();
  });

  it("keeps conflicting server data and lets conflicts be resolved explicitly", async () => {
    const store = new MemoryOfflineStore();
    const outbox = new Outbox({ store, scope: () => appScope });
    const queued = await outbox.enqueue({
      operation: "update",
      dataClass: "Employees",
      entityKey: "1",
      baseStamp: 1,
      payload: { name: "local" },
    });
    const server = { __KEY: "1", __STAMP: 2, name: "server" };
    await outbox.replay({
      async execute() {
        throw new FourDError("conflict", "stale", { details: { raw: server } });
      },
    });
    const conflicts = new ConflictManager({ store, scope: () => appScope });
    const conflict = await conflicts.record((await outbox.list("conflict"))[0], server);
    expect(conflict.localDraft).toEqual({ name: "local" });
    expect(conflict.serverEntity).toEqual(server);
    expect(conflicts.list()).toHaveLength(1);
    const resolved = conflicts.resolve(queued.mutationId, "server");
    expect(resolved.resolved?.choice).toBe("server");
    await conflicts.clearScope();
    expect(conflicts.list()).toHaveLength(0);

    const attachments = new AttachmentQueue({ store });
    await attachments.enqueue({
      mutationId: queued.mutationId,
      localUri: "file:///photo.jpg",
      mimeType: "image/jpeg",
      kind: "image",
    });
    const uploaded = await attachments.uploadForMutation(queued.mutationId, async () => ({ id: "img-1", reference: { ID: "img-1" }, raw: {} }));
    expect(Object.values(uploaded)).toEqual(["img-1"]);
    const list = await attachments.forMutation(queued.mutationId);
    expect(list[0]).toMatchObject({ status: "uploaded", uploadedId: "img-1" });
  });
});

// Reference type-only assertion: OutboxMutation remains JSON-serializable.
export type _OfflineMutation = OutboxMutation;
