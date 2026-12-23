'use strict';

/**
 * Commit and rollback (proposal §11.2 step 6, §11.3). Both work through the
 * store interface, so the same code runs against the in-memory store (offline
 * dry-run simulation, tests) and MySQL (G5+, only with separate approval).
 *
 * commitBatch
 *   - refuses unless the batch exists, is DRY_RUN, finished (finished_at set),
 *     validated with 0 errors, and the input files still have the hashes
 *     recorded at dry-run; a refusal writes nothing, not even to the batch row
 *   - refuses unless every geography table is empty (first load only;
 *     later loads need the diff of proposal §7.2, which is not built yet)
 *   - one transaction: inserts in §4.7 order, then the critical (T) checks
 *     against the rows just written; any failure rolls everything back and
 *     the batch is marked FAILED outside the transaction. The error that
 *     caused it is always the one thrown; errors while cleaning up are added
 *     to it as err.cleanupErrors
 *
 * rollbackBatch (first load)
 *   - refuses if any row of the batch was changed by a later batch, if any of
 *     its review items was resolved by a user, or if anything outside the
 *     batch references its rows (FK or polymorphic)
 *   - one transaction: deletes the batch's rows in reverse order (RESTRICT
 *     FKs stay in force), then marks the batch ROLLED_BACK
 */

const crypto = require('crypto');
const { INSERT_ORDER, BY_NAME } = require('./schema');
const { SNAPSHOT_DATE } = require('./constants');
const { TRUST_COLUMNS } = require('./validate');

class CommitRefused extends Error {
  constructor(message) { super(message); this.code = 'REFUSED'; }
}

const GEO_TABLES = INSERT_ORDER.filter((t) => t !== 'geo_import_batches');
const nowUtc = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

/** Column holding the batch that wrote a row. */
const batchColumn = (table) => (BY_NAME[table].columns.includes('created_batch_id') ? 'created_batch_id' : 'batch_id');

/** Key column read back after insert to map natural keys to ids. */
const readBackColumn = (table) => (table === 'geo_sources' ? 'code' : 'public_id');

function materialize(row, batchId, ids) {
  const def = BY_NAME[row.table];
  const out = { ...row.values };
  for (const [column, ref] of Object.entries(row.refs)) {
    if (ref.key === null || ref.key === undefined) { out[column] = null; continue; }
    const id = ids[ref.table] && ids[ref.table].get(ref.key);
    if (id === undefined) throw new Error(`${row.table} ${row.key}: ${column} -> ${ref.table} ${ref.key} was not inserted`);
    out[column] = id;
  }
  const has = (c) => def.columns.includes(c);
  if (has('public_id')) out.public_id = crypto.randomUUID();
  if (has('status')) out.status = 'ACTIVE';
  if (has('valid_from')) { out.valid_from = null; out.valid_basis = null; }
  if (has('valid_to')) out.valid_to = null;
  if (has('first_seen_on')) { out.first_seen_on = SNAPSHOT_DATE; out.last_seen_on = SNAPSHOT_DATE; }
  if (has('created_batch_id')) out.created_batch_id = batchId;
  if (has('updated_batch_id')) out.updated_batch_id = null;
  if (has('batch_id')) out.batch_id = batchId;
  return out;
}

/** Inserts every planned row in dependency order. Returns rows written per table. */
async function applyPlan(store, plan, batchId) {
  const ids = {};
  const written = {};
  for (const table of GEO_TABLES) {
    const rows = plan.tables[table] || [];
    const materialized = rows.map((r) => materialize(r, batchId, ids));
    await store.insertMany(table, materialized);
    written[table] = rows.length;
    if (BY_NAME[table].kind === 'master' || table === 'geo_sources') {
      const col = readBackColumn(table);
      const back = await store.idMap(table, col, { [batchColumn(table)]: batchId });
      const map = new Map();
      rows.forEach((r, i) => {
        const id = back.get(materialized[i][col]);
        if (id === undefined) throw new Error(`${table} ${r.key} not found after insert`);
        map.set(r.key, id);
      });
      ids[table] = map;
    }
  }
  return written;
}

/** Critical checks (T) on the rows the batch just wrote, inside the transaction. */
async function transactionChecks(store, plan, summary, batchId) {
  const failures = [];
  for (const table of GEO_TABLES) {
    const n = await store.count(table, { [batchColumn(table)]: batchId });
    const planned = (plan.tables[table] || []).length;
    if (n !== planned) failures.push(`${table}: ${n} rows written, ${planned} planned`);
  }
  for (const [key, expected] of Object.entries(summary.trust)) {
    const [table, column] = key.split('.');
    const actual = await store.groupCount(table, column, { [batchColumn(table)]: batchId });
    if (JSON.stringify(sortKeys(actual)) !== JSON.stringify(sortKeys(expected))) failures.push(`${key}: ${JSON.stringify(actual)} written, ${JSON.stringify(expected)} planned`);
  }
  for (const table of ['constituency_district_mappings', 'constituency_mandal_mappings', 'constituency_village_mappings']) {
    const v = await store.count(table, { [batchColumn(table)]: batchId, verification_status: 'VERIFIED' });
    if (v) failures.push(`${table}: ${v} VERIFIED rows (AC mappings are DERIVED only)`);
  }
  const gpCoords = await store.groupCount('gram_panchayats', 'hq_location_source', { created_batch_id: batchId });
  if ((gpCoords.TGRAC || 0) !== summary.gpCoordinates.withCoordinate) failures.push(`GP coordinates: ${gpCoords.TGRAC || 0} written, ${summary.gpCoordinates.withCoordinate} planned`);
  const open = await store.count('geo_review_items', { batch_id: batchId, review_status: 'OPEN' });
  if (open !== (plan.tables.geo_review_items || []).length) failures.push('review items: every first-load item must be OPEN');
  return failures;
}

function sortKeys(o) { return Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1))); }

function sameFiles(recorded, current) {
  const a = (recorded || []).map((f) => `${f.id}:${f.sha256}`).sort();
  const b = current.map((f) => `${f.id}:${f.sha256}`).sort();
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Runs the clean-up steps after `err` in order, stopping at the first that fails. Never throws: failures are added to err.cleanupErrors. */
async function cleanUpAfter(err, steps) {
  for (const [name, step] of steps) {
    try { await step(); } catch (e) {
      err.cleanupErrors = [...(err.cleanupErrors || []), `${name} failed: ${e.message}`];
      return;
    }
  }
}

/** Commits a validated dry-run batch. backupFile is recorded on the batch row together with the outcome. */
async function commitBatch({ store, plan, report, batchPublicId, files, backupFile = null }) {
  const batch = await store.findOne('geo_import_batches', { public_id: batchPublicId });
  if (!batch) throw new CommitRefused(`batch ${batchPublicId} does not exist`);
  if (batch.mode !== 'DRY_RUN') throw new CommitRefused(`batch ${batchPublicId} is ${batch.mode}, not DRY_RUN`);
  if (!batch.finished_at) throw new CommitRefused(`batch ${batchPublicId} did not finish its dry-run (finished_at is not set)`);
  const validation = typeof batch.validation_report === 'string' ? JSON.parse(batch.validation_report) : batch.validation_report;
  if (!validation || validation.ok !== true || validation.errors !== 0) throw new CommitRefused(`batch ${batchPublicId} did not validate cleanly at dry-run`);
  const recorded = typeof batch.files === 'string' ? JSON.parse(batch.files) : batch.files;
  if (!sameFiles(recorded, files)) throw new CommitRefused('input files differ from the files validated at dry-run');
  if (!report.ok) throw new CommitRefused(`validation now reports ${report.errors.length} error(s)`);
  for (const table of GEO_TABLES) {
    if (await store.count(table)) throw new CommitRefused(`${table} is not empty: only the first load is implemented`);
  }
  const backup = backupFile ? { backup_file: backupFile } : {};
  await store.begin();
  try {
    const written = await applyPlan(store, plan, batch.id);
    const failures = await transactionChecks(store, plan, report.summary, batch.id);
    if (failures.length) throw Object.assign(new Error(`critical checks failed: ${failures.join('; ')}`), { failures });
    await store.update('geo_import_batches', batch.id, { mode: 'COMMITTED', counts: written, ...backup, finished_at: nowUtc() });
    await store.commit();
    return { batchId: batch.id, written };
  } catch (err) {
    await cleanUpAfter(err, [
      ['ROLLBACK', () => store.rollback()],
      ['marking the batch FAILED', () => store.update('geo_import_batches', batch.id, { mode: 'FAILED', ...backup, finished_at: nowUtc() })],
    ]);
    throw err;
  }
}

/** Removes a committed first-load batch (proposal §11.3 layer 3). */
async function rollbackBatch({ store, batchPublicId }) {
  const batch = await store.findOne('geo_import_batches', { public_id: batchPublicId });
  if (!batch) throw new CommitRefused(`batch ${batchPublicId} does not exist`);
  if (batch.mode !== 'COMMITTED') throw new CommitRefused(`batch ${batchPublicId} is ${batch.mode}, not COMMITTED`);
  const reasons = [];
  for (const table of GEO_TABLES) {
    if (BY_NAME[table].columns.includes('updated_batch_id')) {
      const changed = await store.count(table, { created_batch_id: batch.id, updated_batch_id: { not: null } });
      if (changed) reasons.push(`${table}: ${changed} row(s) changed by a later batch`);
    }
    for (const ref of await store.referencesFromOutside(table, batch.id)) {
      reasons.push(`${table}: referenced by ${ref.rows} row(s) of ${ref.table}.${ref.column} outside this batch`);
    }
  }
  const resolved = await store.count('geo_review_items', { batch_id: batch.id, review_status: ['RESOLVED', 'DISMISSED'] });
  if (resolved) reasons.push(`geo_review_items: ${resolved} item(s) already resolved by a user`);
  if (reasons.length) throw new CommitRefused(`rollback refused: ${reasons.join('; ')}`);
  await store.begin();
  try {
    const deleted = {};
    for (const table of [...GEO_TABLES].reverse()) {
      deleted[table] = await store.deleteWhere(table, { [batchColumn(table)]: batch.id });
    }
    await store.update('geo_import_batches', batch.id, { mode: 'ROLLED_BACK', finished_at: nowUtc() });
    await store.commit();
    return { deleted };
  } catch (err) {
    await cleanUpAfter(err, [['ROLLBACK', () => store.rollback()]]);
    throw err;
  }
}

module.exports = { applyPlan, commitBatch, rollbackBatch, transactionChecks, materialize, CommitRefused, GEO_TABLES, batchColumn, TRUST_COLUMNS };
