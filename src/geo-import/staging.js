'use strict';

/**
 * Staging tables stg_geo_<table> (proposal §11.2 step 2).
 *
 * NOT EXECUTED AT G4. These tables are not among the 23 approved migrations:
 * they are scratch tables created at run time, and only when the operator
 * passes --create-staging to a database dry-run (G5, separate approval).
 * Each staged row keeps the batch, the source row number, the natural key,
 * the exact text payload, its SHA-256 and the row's validation errors.
 */

const crypto = require('crypto');
const { INSERT_ORDER } = require('./schema');
const { ident } = require('./store-mysql');

const STAGED_TABLES = INSERT_ORDER.filter((t) => t !== 'geo_import_batches' && t !== 'geo_change_events');
const stagingName = (table) => `stg_geo_${table}`;
const STAGING_TABLE_NAMES = STAGED_TABLES.map(stagingName);

/** Refuses any table that is not one of the 21 staging tables: cleanup can never reach a master table. */
function assertStagingTable(name) {
  if (!STAGING_TABLE_NAMES.includes(name) || !name.startsWith('stg_geo_') || INSERT_ORDER.includes(name)) {
    throw new Error(`${JSON.stringify(name)} is not a staging table`);
  }
  return name;
}

/** Staging only in the rehearsal database (decision F3). Checked again here, after the guard. */
function assertStagingDatabase(store) {
  // eslint-disable-next-line global-require
  const { STAGING_DATABASES } = require('./guard');
  if (store.kind === 'mysql' && !STAGING_DATABASES.includes(store.database)) {
    throw new Error(`staging tables are allowed only in ${STAGING_DATABASES.join(', ')}, not in ${store.database} (decision F3)`);
  }
}

function stagingDdl(table) {
  const name = stagingName(table);
  return `CREATE TABLE IF NOT EXISTS ${ident(name)} (`
    + '`id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, '
    + '`batch_id` BIGINT UNSIGNED NOT NULL, '
    + '`row_no` INT UNSIGNED NULL, '
    + '`source_file` VARCHAR(500) NULL, '
    + '`row_key` VARCHAR(700) NOT NULL, '
    + '`payload` JSON NOT NULL, '
    + '`row_sha256` CHAR(64) NOT NULL, '
    + '`errors` JSON NULL, '
    + '`created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, '
    + `KEY ${ident(`ix_${name}_batch`)} (\`batch_id\`)`
    + ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
}

function payloadOf(row) {
  const refs = Object.fromEntries(Object.entries(row.refs).map(([c, r]) => [c, `${r.table}:${r.key}`]));
  return { table: row.table, key: row.key, values: row.values, refs, trust: row.trust, ...(row.batchKey ? { batch: row.batchKey } : {}) };
}

function rowSha(row) {
  return crypto.createHash('sha256').update(JSON.stringify(payloadOf(row))).digest('hex');
}

async function createStagingTables(store) {
  assertStagingDatabase(store);
  for (const t of STAGED_TABLES) await store.q(stagingDdl(t));
}

/** Rows staged for one batch, per master table, read back from the database. */
async function stagedCounts(store, batchId) {
  const out = {};
  for (const t of STAGED_TABLES) out[t] = await store.count(assertStagingTable(stagingName(t)), { batch_id: batchId });
  return out;
}

/**
 * Batch-specific cleanup (decision F3): deletes the staged rows of ONE batch
 * from the 21 stg_geo_* tables. With dropEmpty, a staging table that holds
 * no rows of any batch afterwards is dropped. Master tables, the batch row
 * and every other batch's staged rows are never touched.
 */
async function cleanupStaging(store, batchId, { dropEmpty = false } = {}) {
  assertStagingDatabase(store);
  if (!Number.isInteger(Number(batchId)) || Number(batchId) <= 0) throw new Error(`bad batch id ${batchId}`);
  const deleted = {};
  const dropped = [];
  for (const t of STAGED_TABLES) {
    const name = assertStagingTable(stagingName(t));
    const res = await store.q(`DELETE FROM ${ident(name)} WHERE \`batch_id\` = ?`, [batchId]);
    deleted[t] = res && res.affectedRows !== undefined ? res.affectedRows : null;
    if (dropEmpty && (await store.count(name)) === 0) {
      await store.q(`DROP TABLE ${ident(name)}`);
      dropped.push(name);
    }
  }
  return { deleted, dropped };
}

async function stagePlan(store, batchId, plan) {
  assertStagingDatabase(store);
  const counts = {};
  for (const t of STAGED_TABLES) {
    const rows = (plan.tables[t] || []).map((r) => ({
      batch_id: batchId, row_no: r.rowNo, source_file: r.file, row_key: String(r.key), payload: payloadOf(r), row_sha256: rowSha(r), errors: r.errors.length ? r.errors : null,
    }));
    await store.insertMany(stagingName(t), rows);
    counts[t] = rows.length;
  }
  return counts;
}

module.exports = { STAGED_TABLES, STAGING_TABLE_NAMES, stagingName, stagingDdl, createStagingTables, stagePlan, stagedCounts, cleanupStaging, assertStagingTable, rowSha, payloadOf };
