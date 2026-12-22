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
  return { table: row.table, key: row.key, values: row.values, refs, trust: row.trust };
}

function rowSha(row) {
  return crypto.createHash('sha256').update(JSON.stringify(payloadOf(row))).digest('hex');
}

async function createStagingTables(store) {
  for (const t of STAGED_TABLES) await store.q(stagingDdl(t));
}

async function stagePlan(store, batchId, plan) {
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

module.exports = { STAGED_TABLES, stagingName, stagingDdl, createStagingTables, stagePlan, rowSha, payloadOf };
