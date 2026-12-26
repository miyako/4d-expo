import { createRequire } from "node:module";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import type { SqlDatabase } from "@4d/offline";

/** Node built-in SQLite adapter used only by the SQL store tests. */
const require = createRequire(import.meta.url);
// Loaded through createRequire because Vitest 2's Vite 5 runtime does not
// recognize node:sqlite as a builtin in its module list.
const { DatabaseSync } = require("node:sqlite") as { DatabaseSync: new (file: string) => DatabaseSyncType };

export function nodeSqliteDatabase(file = ":memory:"): SqlDatabase & { raw: DatabaseSyncType } {
  const raw = new DatabaseSync(file);
  return {
    raw,
    async exec(sql) {
      raw.exec(sql);
    },
    async run(sql, params = []) {
      const result = raw.prepare(sql).run(...(params as never[]));
      return { changes: Number(result.changes) };
    },
    async all<T = Record<string, unknown>>(sql: string, params: readonly unknown[] = []) {
      return raw.prepare(sql).all(...(params as never[])) as T[];
    },
    async get<T = Record<string, unknown>>(sql: string, params: readonly unknown[] = []) {
      const row = raw.prepare(sql).get(...(params as never[]));
      return (row as T | undefined) ?? null;
    },
    async close() {
      raw.close();
    },
  };
}
