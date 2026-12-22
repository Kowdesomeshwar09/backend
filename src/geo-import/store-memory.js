'use strict';

/**
 * In-memory store with the same interface as store-mysql.js. Used for the
 * offline dry-run (a full simulation of the commit) and for the tests.
 * It enforces what MySQL would: NOT NULL, unique keys (with the generated
 * is_current column), FK existence on insert, ON DELETE RESTRICT, the
 * CHECK constraints of schema.js, and transaction rollback.
 */

const { TABLES, BY_NAME } = require('./schema');

class StoreError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const EXTRA_TABLES = { users: { name: 'users', columns: ['id'], nullable: [], fks: {}, unique: [], checks: {} } };
const def = (t) => BY_NAME[t] || EXTRA_TABLES[t];
/** filter values: a scalar (equals), an array (IN) or { not: x } (IS NOT / <>). */
const matches = (row, filter) => Object.entries(filter).every(([k, v]) => {
  if (Array.isArray(v)) return v.includes(row[k]);
  if (v !== null && typeof v === 'object' && 'not' in v) return row[k] !== undefined && row[k] !== v.not;
  return row[k] === v;
});

class MemoryStore {
  constructor() {
    this.kind = 'memory';
    this.data = {};
    this.nextId = {};
    for (const t of [...TABLES.map((x) => x.name), 'users']) { this.data[t] = []; this.nextId[t] = 1; }
    this.snapshot = null;
    this.index = null; // lazily built: table -> { ids: Map(id -> row), unique: Map('cols' -> Map(values -> id)) }
    this.failOn = null; // tests: { table, afterRows } makes the n-th insert into `table` fail
  }

  async begin() {
    if (this.snapshot) throw new StoreError('TX', 'transaction already open');
    this.snapshot = JSON.stringify({ data: this.data, nextId: this.nextId });
  }

  async commit() {
    if (!this.snapshot) throw new StoreError('TX', 'no open transaction');
    this.snapshot = null;
  }

  async rollback() {
    if (!this.snapshot) return;
    const s = JSON.parse(this.snapshot);
    this.data = s.data;
    this.nextId = s.nextId;
    this.snapshot = null;
    this.index = null;
  }

  idx(table) {
    if (!this.index) this.index = {};
    if (!this.index[table]) {
      const d = def(table);
      const entry = { ids: new Map(), unique: new Map(d.unique.map((cols) => [cols.join(','), new Map()])) };
      for (const r of this.data[table]) this.indexRow(table, r, entry);
      this.index[table] = entry;
    }
    return this.index[table];
  }

  indexRow(table, row, entry = this.idx(table)) {
    entry.ids.set(row.id, row);
    for (const cols of def(table).unique) {
      const vals = cols.map((c) => row[c]);
      if (vals.some((v) => v === null || v === undefined)) continue;
      entry.unique.get(cols.join(',')).set(JSON.stringify(vals), row.id);
    }
  }

  get inTransaction() { return this.snapshot !== null; }

  async close() {}

  check(table, row) {
    const d = def(table);
    for (const c of d.columns) {
      if ((row[c] === null || row[c] === undefined) && !d.nullable.includes(c)) throw new StoreError('NOT_NULL', `${table}.${c} cannot be NULL`);
    }
    for (const c of Object.keys(row)) {
      if (c !== 'id' && c !== 'is_current' && !d.columns.includes(c)) throw new StoreError('COLUMN', `${table}.${c} does not exist`);
    }
    for (const [col, parent] of Object.entries(d.fks)) {
      if (row[col] === null || row[col] === undefined) continue;
      if (!this.idx(parent).ids.has(row[col])) throw new StoreError('FK', `${table}.${col} = ${row[col]}: no ${parent} row (FK)`);
    }
    for (const [name, fn] of Object.entries(d.checks)) {
      if (!fn(row)) throw new StoreError('CHECK', `${table}: CHECK ${name} failed`);
    }
    for (const cols of d.unique) {
      const vals = cols.map((c) => row[c]);
      if (vals.some((v) => v === null || v === undefined)) continue;
      const holder = this.idx(table).unique.get(cols.join(',')).get(JSON.stringify(vals));
      if (holder !== undefined && holder !== row.id) throw new StoreError('DUPLICATE', `${table}: duplicate (${cols.join(', ')}) = ${vals.join(', ')}`);
    }
  }

  async insertMany(table, rows) {
    for (const input of rows) {
      if (this.failOn && this.failOn.table === table) {
        this.failOn.afterRows -= 1;
        if (this.failOn.afterRows < 0) throw new StoreError('INJECTED', `injected failure while inserting into ${table}`);
      }
      const row = { ...input, id: this.nextId[table] };
      if ('link_status' in row) row.is_current = row.link_status === 'CURRENT' ? 1 : null;
      this.check(table, row);
      this.nextId[table] += 1;
      this.data[table].push(row);
      this.indexRow(table, row);
    }
    return rows.length;
  }

  async insertOne(table, row) {
    await this.insertMany(table, [row]);
    return this.nextId[table] - 1;
  }

  async update(table, id, fields) {
    const row = this.data[table].find((r) => r.id === id);
    if (!row) throw new StoreError('NOT_FOUND', `${table} ${id} not found`);
    const next = { ...row, ...fields };
    this.check(table, next);
    Object.assign(row, fields);
    this.index = null;
  }

  async findOne(table, filter) {
    return this.data[table].find((r) => matches(r, filter)) || null;
  }

  async idMap(table, keyColumn, filter) {
    return new Map(this.data[table].filter((r) => matches(r, filter)).map((r) => [r[keyColumn], r.id]));
  }

  async rows(table, filter = {}) {
    return this.data[table].filter((r) => matches(r, filter)).map((r) => ({ ...r }));
  }

  async count(table, filter = {}) {
    return this.data[table].filter((r) => matches(r, filter)).length;
  }

  async groupCount(table, column, filter = {}) {
    const out = {};
    for (const r of this.data[table].filter((x) => matches(x, filter))) {
      if (r[column] === null || r[column] === undefined) continue;
      out[r[column]] = (out[r[column]] || 0) + 1;
    }
    return out;
  }

  /** Rows outside `batchId` that reference rows of `table` created by `batchId` (FK or polymorphic). */
  async referencesFromOutside(table, batchId) {
    const ids = new Set(this.data[table].filter((r) => r.created_batch_id === batchId || r.batch_id === batchId).map((r) => r.id));
    const found = [];
    if (!ids.size) return found;
    for (const [child, rows] of Object.entries(this.data)) {
      const d = def(child);
      const batchOf = (r) => (r.created_batch_id !== undefined ? r.created_batch_id : r.batch_id);
      for (const [col, parent] of Object.entries(d.fks)) {
        if (parent !== table) continue;
        const n = rows.filter((r) => ids.has(r[col]) && batchOf(r) !== batchId).length;
        if (n) found.push({ table: child, column: col, rows: n });
      }
      if (d.polymorphic) {
        const n = rows.filter((r) => r[d.polymorphic.type] === table && ids.has(r[d.polymorphic.id]) && batchOf(r) !== batchId).length;
        if (n) found.push({ table: child, column: d.polymorphic.id, rows: n });
      }
    }
    return found;
  }

  /** DELETE with ON DELETE RESTRICT semantics. */
  async deleteWhere(table, filter) {
    const victims = this.data[table].filter((r) => matches(r, filter));
    const ids = new Set(victims.map((r) => r.id));
    for (const [child, rows] of Object.entries(this.data)) {
      for (const [col, parent] of Object.entries(def(child).fks)) {
        if (parent !== table) continue;
        const blocking = rows.find((r) => ids.has(r[col]) && !(child === table && ids.has(r.id)));
        if (blocking) throw new StoreError('FK_RESTRICT', `cannot delete ${table} ${blocking[col]}: referenced by ${child}.${col} (RESTRICT)`);
      }
    }
    this.data[table] = this.data[table].filter((r) => !ids.has(r.id));
    this.index = null;
    return ids.size;
  }
}

module.exports = { MemoryStore, StoreError };
