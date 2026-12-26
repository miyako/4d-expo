import type { OfflineScope, SqlDatabase } from "@4d/offline";
import { SqlOfflineStore } from "@4d/offline";

export interface ExpoSqliteOptions {
  databaseName: string;
}

/** SqlDatabase adapter over expo-sqlite (async API). */
export async function openExpoSqliteDatabase(options: ExpoSqliteOptions): Promise<SqlDatabase> {
  const SQLite = await import("expo-sqlite");
  const db = await SQLite.openDatabaseAsync(options.databaseName);
  return {
    async exec(sql) {
      await db.execAsync(sql);
    },
    async run(sql: string, params: readonly unknown[] = []) {
      const result = await db.runAsync(sql, [...params]);
      return { changes: result.changes };
    },
    async all<T = Record<string, unknown>>(sql: string, params: readonly unknown[] = []) {
      return db.getAllAsync<T>(sql, [...params]);
    },
    async get<T = Record<string, unknown>>(sql: string, params: readonly unknown[] = []) {
      return db.getFirstAsync<T>(sql, [...params]);
    },
    async close() {
      await db.closeAsync();
    },
  };
}

export async function createExpoOfflineStore(options: {
  databaseName: string;
  defaultScope?: Partial<OfflineScope>;
}): Promise<SqlOfflineStore> {
  const db = await openExpoSqliteDatabase({ databaseName: options.databaseName });
  const store = new SqlOfflineStore(db, { defaultScope: options.defaultScope });
  await store.initialize();
  return store;
}
