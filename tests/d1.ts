import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
/** Runs the real migration and SQLite semantics behind the small D1 API used by Drizzle. */
export function testDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys=ON");
  for (const name of readdirSync("migrations")
    .filter((n) => n.endsWith(".sql"))
    .sort())
    sqlite.exec(readFileSync("migrations/" + name, "utf8"));
  class Statement {
    constructor(
      public query: string,
      public args: SQLInputValue[] = [],
    ) {}
    bind(...args: SQLInputValue[]) {
      return new Statement(this.query, args);
    }
    async all() {
      const prepared = sqlite.prepare(this.query);
      const rows = prepared.all(...this.args);
      return {
        success: true,
        results: rows,
        meta: {
          changes: 0,
          duration: 0,
          last_row_id: 0,
          changed_db: false,
          size_after: 0,
          rows_read: rows.length,
          rows_written: 0,
        },
      };
    }
    async run() {
      const result = sqlite.prepare(this.query).run(...this.args);
      return {
        success: true,
        results: [],
        meta: {
          changes: Number(result.changes),
          duration: 0,
          last_row_id: Number(result.lastInsertRowid),
        },
      };
    }
    async raw() {
      const prepared = sqlite.prepare(this.query);
      prepared.setReturnArrays(true);
      return prepared.all(...this.args);
    }
    async first(column?: string) {
      const row = sqlite.prepare(this.query).get(...this.args);
      return column ? (row?.[column] ?? null) : (row ?? null);
    }
  }
  const binding = {
    prepare: (query: string) => new Statement(query),
    batch: async (statements: Statement[]) => {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.all());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    exec: async (query: string) => {
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
  };
  return {
    binding: binding as unknown as D1Database,
    sqlite,
    close: () => sqlite.close(),
  };
}
