'use strict';

/**
 * The import steps (proposal §11.2), shared by the CLI and the tests.
 *
 *   prepare()          pre-flight + load + build + validate (no database)
 *   dryRunOffline()    prepare, then simulate the commit in an in-memory store
 *                      and verify it field by field; writes the preview
 *   dryRunDatabase()   prepare, record a DRY_RUN batch, optionally stage rows;
 *                      writes the preview. G5 only, after approval
 *   commitDatabase()   prepare again, check the backup file, commit the DRY_RUN
 *                      batch in one transaction, verify. G5 only, after approval
 */

const fs = require('fs');
const crypto = require('crypto');
const { verifyRawManifest, loadInputs, fingerprint } = require('./inputs');
const { buildSources } = require('./sources');
const { buildPlan } = require('./transform');
const { CORRECTIONS, loadCorrection, addCorrection } = require('./corrections');
const { validatePlan } = require('./validate');
const { MemoryStore } = require('./store-memory');
const { commitBatch } = require('./commit');
const { verifyBatch } = require('./verify');
const { createStagingTables, stagePlan, stagedCounts, STAGED_TABLES } = require('./staging');
const { INSERT_ORDER } = require('./schema');
const { writePreview, writeResult } = require('./preview');
const { TOOL_VERSION, SNAPSHOT_DATE } = require('./constants');

const nowUtc = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

/** Row counts that a source file itself states (LGD XLSX parse log). Others stay NULL: nothing is invented. */
function sourceRowCounts(parseLog) {
  const byFile = { Villageof: 'LGD_VILLAGES_XLSX', Pri_Lb: 'LGD_PRI_XLSX', Village_Gram: 'LGD_VILLAGE_GP_XLSX', Ulb_Specific: 'LGD_ULBS_XLSX', U_Lbward: 'LGD_WARDS_XLSX' };
  const out = {};
  for (const f of (parseLog.json.files || [])) {
    const code = Object.entries(byFile).find(([p]) => f.file.startsWith(p));
    if (code && Number.isInteger(f.rows_written)) out[code[1]] = f.rows_written;
  }
  return out;
}

/** `expected` marks the real data, which always gets the approved corrections. Tests on synthetic data pass their own, or none. */
function prepare({ root, overlay = null, expected = null, corrections = expected ? CORRECTIONS : [] }) {
  const manifest = verifyRawManifest(root);
  const inputs = loadInputs(root, overlay);
  const plan = buildPlan(inputs);
  const sources = buildSources(manifest, sourceRowCounts(inputs.parseLog));
  plan.tables.geo_sources = sources.rows;
  sources.errors.forEach((e) => plan.issue('ERROR', 'SOURCE', e));
  const loadedCorrections = corrections.map((c) => loadCorrection(c, { root, inputs }));
  loadedCorrections.forEach((c) => addCorrection(plan, c));
  if (!manifest.ok) {
    plan.issue('ERROR', 'PREFLIGHT', `raw manifest: ${manifest.matched}/${manifest.entries} match; mismatched ${manifest.mismatched.join(', ') || 0}; missing ${manifest.missing.join(', ') || 0}; unlisted ${manifest.unlisted.join(', ') || 0}`);
  }
  if (expected && manifest.entries !== expected.rawManifestEntries) plan.issue('ERROR', 'PREFLIGHT', `raw manifest lists ${manifest.entries} files, expected ${expected.rawManifestEntries}`);
  const report = validatePlan(plan, { expected });
  return { manifest, inputs, plan, report, files: fingerprint(inputs, loadedCorrections) };
}

function batchRow(publicId, files, report, runBy) {
  return {
    public_id: publicId,
    label: `M2 geography first load (snapshot ${SNAPSHOT_DATE})`,
    snapshot_date: SNAPSHOT_DATE,
    mode: 'DRY_RUN',
    files,
    counts: report.summary.rows,
    validation_report: { ok: report.ok, errors: report.errors.length, warnings: report.warnings.length, failedChecks: report.checks.filter((c) => !c.ok).map((c) => c.name) },
    backup_file: null,
    run_by: runBy,
    tool_version: TOOL_VERSION,
    started_at: nowUtc(),
    finished_at: null,
  };
}

async function dryRunOffline({ root, overlay = null, expected = null, corrections, reportDir = null, runBy = 'geo-import offline dry-run' }) {
  const prepared = prepare({ root, overlay, expected, corrections });
  const { plan, report, files, manifest } = prepared;
  const batchPublicId = crypto.randomUUID();
  const store = new MemoryStore();
  await store.insertOne('geo_import_batches', { ...batchRow(batchPublicId, files, report, runBy), finished_at: nowUtc() });
  let simulation;
  let verification = null;
  if (!report.ok) {
    simulation = { skipped: 'validation reported errors, so the commit was not simulated' };
  } else {
    try {
      const res = await commitBatch({ store, plan, report, batchPublicId, files });
      simulation = { ok: true, written: res.written, corrections: res.corrections };
      verification = await verifyBatch({ store, batchPublicId, plan, report });
    } catch (err) {
      simulation = { ok: false, error: err.message };
    }
  }
  const ctx = { batchPublicId, mode: 'DRY_RUN (offline: no database)', generatedAt: nowUtc(), source: root, overlay, manifest, files, report, plan, simulation, verification };
  const written = reportDir ? writePreview(reportDir, ctx) : null;
  return { ...prepared, batchPublicId, simulation, verification, store, written };
}

/* ---- database modes: written at G4, run only at G5 with separate approval ---- */

/** Row counts of the 22 geography master tables (all but the batch table). */
async function masterCounts(store) {
  const out = {};
  for (const t of INSERT_ORDER) if (t !== 'geo_import_batches') out[t] = await store.count(t);
  return out;
}

class DryRunStopped extends Error {
  constructor(message, detail) { super(message); this.code = 'DRY_RUN_STOPPED'; this.detail = detail; }
}

/**
 * Database dry-run (G5). Order:
 *  1. build and validate the plan offline; any ERROR stops here, before any write;
 *  2. read the master-table row counts;
 *  3. insert ONE geo_import_batches row, mode DRY_RUN (decision F2);
 *  4. with createStaging (brs_geo_rehearsal only, decision F3): create the
 *     stg_geo_* tables, stage every planned row, read the staged counts back
 *     and stop if any differs from the plan;
 *  5. read the master-table row counts again and stop if any changed;
 *  6. set finished_at and write the preview.
 * No master geography table is written.
 */
async function dryRunDatabase({ store, root, overlay = null, expected, reportDir, createStaging = false, runBy }) {
  const prepared = prepare({ root, overlay, expected });
  if (!prepared.report.ok) {
    throw new DryRunStopped(`validation found ${prepared.report.errors.length} error(s); nothing was written to ${store.database}`, prepared.report.errors.slice(0, 20));
  }
  const before = await masterCounts(store);
  const batchPublicId = crypto.randomUUID();
  const batchId = await store.insertOne('geo_import_batches', batchRow(batchPublicId, prepared.files, prepared.report, runBy));
  let staging = null;
  let stagedReadBack = null;
  if (createStaging) {
    await createStagingTables(store);
    staging = await stagePlan(store, batchId, prepared.plan);
    stagedReadBack = await stagedCounts(store, batchId);
    const wrong = STAGED_TABLES.filter((t) => stagedReadBack[t] !== (prepared.plan.tables[t] || []).length);
    if (wrong.length) throw new DryRunStopped(`staged row counts differ from the plan in ${wrong.join(', ')} (batch ${batchPublicId})`, { planned: Object.fromEntries(wrong.map((t) => [t, (prepared.plan.tables[t] || []).length])), staged: stagedReadBack });
  }
  const after = await masterCounts(store);
  const changed = Object.keys(before).filter((t) => before[t] !== after[t]);
  if (changed.length) throw new DryRunStopped(`master table row counts changed during the dry-run: ${changed.join(', ')} (batch ${batchPublicId})`, { before, after });
  await store.update('geo_import_batches', batchId, { finished_at: nowUtc() });
  const written = writePreview(reportDir, { batchPublicId, mode: `DRY_RUN (database ${store.database})`, generatedAt: nowUtc(), source: root, overlay, manifest: prepared.manifest, files: prepared.files, report: prepared.report, plan: prepared.plan, staging });
  return { ...prepared, batchPublicId, batchId, staging, stagedReadBack, masterBefore: before, masterAfter: after, written };
}

async function commitDatabase({ store, root, overlay = null, expected, reportDir, batchPublicId, backupFile }) {
  if (!backupFile || !fs.existsSync(backupFile) || fs.statSync(backupFile).size === 0) {
    throw new Error('a non-empty mysqldump backup file (--backup) taken before the commit is required (proposal §11.3 layer 2)');
  }
  const prepared = prepare({ root, overlay, expected });
  const res = await commitBatch({ store, plan: prepared.plan, report: prepared.report, batchPublicId, files: prepared.files, backupFile });
  const verification = await verifyBatch({ store, batchPublicId, plan: prepared.plan, report: prepared.report });
  const file = writeResult(reportDir, { batchPublicId, generatedAt: nowUtc(), verification, committed: true });
  return { ...res, verification, file };
}

async function verifyDatabase({ store, root, overlay = null, expected, reportDir, batchPublicId }) {
  const prepared = prepare({ root, overlay, expected });
  const verification = await verifyBatch({ store, batchPublicId, plan: prepared.plan, report: prepared.report });
  const file = writeResult(reportDir, { batchPublicId, generatedAt: nowUtc(), verification, committed: true });
  return { verification, file };
}

module.exports = { prepare, dryRunOffline, dryRunDatabase, commitDatabase, verifyDatabase, batchRow, masterCounts, DryRunStopped };
