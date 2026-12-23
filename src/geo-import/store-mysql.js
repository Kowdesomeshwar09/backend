'use strict';

/**
 * MySQL store (same interface as store-memory.js). WRITTEN AT G4, NOT RUN:
 * during G4 it is exercised only with a fake connection that records SQL.
 *
 * - Every value is a bound parameter; table and column names come only from
 *   schema.js and are checked against /^[a-z0-9_]+$/ before use.
 * - The connection is created by the caller (cli.js) only after the target
 *   guard has passed (guard.js); this module never reads credentials.
 * - One connection, explicit START TRANSACTION / COMMIT / ROLLBACK.
 */

const { BY_NAME } = require('./schema');

const IDENT = /^[a-z0-9_]+$/;
const JSON_COLUMNS = new Set(['files', 'counts', 'validation_report', 'source_row', 'old_values', 'new_values', 'payload', 'errors']);
const CHUNK = 500;

function ident(name) {
  if (!IDENT.test(name)) throw new Error(`unsafe identifier ${JSON.stringify(name)}`);
  return `\`${name}\``;
}

function where(filter) {
  const parts = [];
  const params = [];
  for (const [k, v] of Object.entries(filter)) {
    if (Array.isArray(v)) { parts.push(`${ident(k)} IN (${v.map(() => '?').join(', ')})`); params.push(...v); } else if (v !== null && typeof v === 'object' && 'not' in v) {
      if (v.not === null) parts.push(`${ident(k)} IS NOT NULL`);
      else { parts.push(`${ident(k)} <> ?`); params.push(v.not); }
    } else if (v === null) parts.push(`${ident(k)} IS NULL`);
    else { parts.push(`${ident(k)} = ?`); params.push(v); }
  }
  return { sql: parts.length ? ` WHERE ${parts.join(' AND ')}` : '', params };
}

const encode = (column, value) => (JSON_COLUMNS.has(column) && value !== null && value !== undefined && typeof value !== 'string' ? JSON.stringify(value) : value);

class MysqlStore {
  /** conn: a mysql2/promise connection (or a test double with query(sql, params) -> [rows]). */
  constructor(conn, { database }) {
    if (!conn || typeof conn.query !== 'function') throw new Error('MysqlStore needs a connection');
    this.kind = 'mysql';
    this.conn = conn;
    this.database = database;
    this.tx = false;
  }

  async q(sql, params = []) {
    const [rows] = await this.conn.query(sql, params);
    return rows;
  }

  async begin() {
    if (this.tx) throw new Error('transaction already open');
    await this.q('START TRANSACTION');
    this.tx = true;
  }

  async commit() { await this.q('COMMIT'); this.tx = false; }

  async rollback() { if (this.tx) { await this.q('ROLLBACK'); this.tx = false; } }

  get inTransaction() { return this.tx; }

  async close() { if (this.conn.end) await this.conn.end(); }

  async insertMany(table, rows) {
    if (!rows.length) return 0;
    const def = BY_NAME[table] || null;
    const columns = Object.keys(rows[0]);
    if (def) for (const c of columns) if (!def.columns.includes(c)) throw new Error(`${table}.${c} is not a column`);
    for (let i = 0; i < rows.length; i += CHUNK) {
      const chunk = rows.slice(i, i + CHUNK);
      const params = [];
      const tuples = chunk.map((r) => {
        columns.forEach((c) => params.push(encode(c, r[c] === undefined ? null : r[c])));
        return `(${columns.map(() => '?').join(', ')})`;
      });
      await this.q(`INSERT INTO ${ident(table)} (${columns.map(ident).join(', ')}) VALUES ${tuples.join(', ')}`, params);
    }
    return rows.length;
  }

  async insertOne(table, row) {
    const columns = Object.keys(row);
    const res = await this.q(`INSERT INTO ${ident(table)} (${columns.map(ident).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, columns.map((c) => encode(c, row[c])));
    return res && res.insertId;
  }

  async update(table, id, fields) {
    const columns = Object.keys(fields);
    await this.q(`UPDATE ${ident(table)} SET ${columns.map((c) => `${ident(c)} = ?`).join(', ')} WHERE \`id\` = ?`, [...columns.map((c) => encode(c, fields[c])), id]);
  }

  async findOne(table, filter) {
    const w = where(filter);
    const rows = await this.q(`SELECT * FROM ${ident(table)}${w.sql} LIMIT 1`, w.params);
    return rows && rows.length ? rows[0] : null;
  }

  async idMap(table, keyColumn, filter) {
    const w = where(filter);
    const rows = await this.q(`SELECT \`id\`, ${ident(keyColumn)} AS k FROM ${ident(table)}${w.sql}`, w.params);
    return new Map((rows || []).map((r) => [r.k, r.id]));
  }

  async rows(table, filter = {}) {
    const w = where(filter);
    return (await this.q(`SELECT * FROM ${ident(table)}${w.sql}`, w.params)) || [];
  }

  async count(table, filter = {}) {
    const w = where(filter);
    const rows = await this.q(`SELECT COUNT(*) AS n FROM ${ident(table)}${w.sql}`, w.params);
    return Number(rows && rows[0] ? rows[0].n : 0);
  }

  async groupCount(table, column, filter = {}) {
    const w = where({ ...filter, [column]: { not: null } });
    const rows = await this.q(`SELECT ${ident(column)} AS v, COUNT(*) AS n FROM ${ident(table)}${w.sql} GROUP BY ${ident(column)}`, w.params);
    return Object.fromEntries((rows || []).map((r) => [r.v, Number(r.n)]));
  }

  /**
   * Rows outside `batchId` that reference rows of `table` created by the batch.
   * Foreign keys are read from information_schema, so tables added by later
   * milestones (party organisation, issues, RBAC) are covered too.
   */
  async referencesFromOutside(table, batchId) {
    const found = [];
    const own = BY_NAME[table].columns.includes('created_batch_id') ? 'created_batch_id' : 'batch_id';
    const fks = await this.q(
      'SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.KEY_COLUMN_USAGE WHERE REFERENCED_TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME = ? AND REFERENCED_COLUMN_NAME = \'id\'',
      [this.database, table],
    );
    for (const fk of fks || []) {
      const child = BY_NAME[fk.t];
      const childBatch = child ? (child.columns.includes('created_batch_id') ? 'created_batch_id' : child.columns.includes('batch_id') ? 'batch_id' : null) : null;
      const outside = childBatch ? ` AND NOT (ch.${ident(childBatch)} <=> ?)` : '';
      const params = childBatch ? [batchId, batchId] : [batchId];
      const rows = await this.q(
        `SELECT COUNT(*) AS n FROM ${ident(fk.t)} ch JOIN ${ident(table)} p ON p.\`id\` = ch.${ident(fk.c)} WHERE p.${ident(own)} = ?${outside}`, params,
      );
      const n = Number(rows && rows[0] ? rows[0].n : 0);
      if (n) found.push({ table: fk.t, column: fk.c, rows: n });
    }
    for (const poly of ['geo_name_aliases', 'geo_review_items', 'geo_change_events']) {
      const d = BY_NAME[poly];
      const childBatch = d.columns.includes('created_batch_id') ? 'created_batch_id' : 'batch_id';
      const rows = await this.q(
        `SELECT COUNT(*) AS n FROM ${ident(poly)} ch JOIN ${ident(table)} p ON p.\`id\` = ch.\`entity_id\` WHERE ch.\`entity_type\` = ? AND p.${ident(own)} = ? AND NOT (ch.${ident(childBatch)} <=> ?)`,
        [table, batchId, batchId],
      );
      const n = Number(rows && rows[0] ? rows[0].n : 0);
      if (n) found.push({ table: poly, column: 'entity_id', rows: n });
    }
    return found;
  }

  async deleteWhere(table, filter) {
    const w = where(filter);
    const res = await this.q(`DELETE FROM ${ident(table)}${w.sql}`, w.params);
    return res && res.affectedRows !== undefined ? res.affectedRows : 0;
  }
}

/**
 * Prepares a new connection for the importer and returns its store.
 *  - refuses when the server reports another database than the one asked for;
 *  - sets the session time zone to UTC, as the application's Sequelize settings
 *    do (config/database.js, timezone '+00:00'), so created_at / updated_at
 *    (DEFAULT CURRENT_TIMESTAMP) agree with started_at / finished_at.
 * Runs before any write; reads the setting back and refuses if it did not hold.
 */
const SESSION_TIME_ZONE = '+00:00';
async function openStore(conn, database) {
  const [[target]] = await conn.query('SELECT DATABASE() AS db');
  if (target.db !== database) throw new Error(`connected to ${target.db}, expected ${database}`);
  await conn.query('SET time_zone = ?', [SESSION_TIME_ZONE]);
  const [[session]] = await conn.query('SELECT @@session.time_zone AS tz');
  if (session.tz !== SESSION_TIME_ZONE) throw new Error(`session time zone is ${session.tz}, expected ${SESSION_TIME_ZONE}`);
  return new MysqlStore(conn, { database });
}

module.exports = { MysqlStore, openStore, SESSION_TIME_ZONE, ident, where };
