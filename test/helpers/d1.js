// A D1 double on Node's built-in SQLite (D1 is SQLite): prepare().bind().run()/all()/first() and batch().
// Like D1, binding undefined is an error.
import { DatabaseSync } from "node:sqlite";

export function fakeD1() {
  const db = new DatabaseSync(":memory:");
  const statement = (sql, args = []) => ({
    bind: (...values) => {
      if (values.some(v => v === undefined)) throw new Error(`D1_TYPE_ERROR: undefined bound in: ${sql}`);
      return statement(sql, values);
    },
    run: async () => {
      const r = db.prepare(sql).run(...args);
      return { success: true, meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } };
    },
    all: async () => ({ success: true, results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null
  });
  return {
    prepare: sql => statement(sql),
    batch: async list => { const out = []; for (const s of list) out.push(await s.run()); return out; },
    sql: db
  };
}
