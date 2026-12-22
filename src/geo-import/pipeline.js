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
const { validatePlan } = require('./validate');
const { MemoryStore } = require('./store-memory');
const { commitBatch } = require('./commit');
const { verifyBatch } = require('./verify');
const { createStagingTables, stagePlan } = require('./staging');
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

function prepare({ root, overlay = null, expected = null }) {
  const manifest = verifyRawManifest(root);
  const inputs = loadInputs(root, overlay);
  const plan = buildPlan(inputs);
  const sources = buildSources(manifest, sourceRowCounts(inputs.parseLog));
  plan.tables.geo_sources = sources.rows;
  sources.errors.forEach((e) => plan.issue('ERROR', 'SOURCE', e));
  if (!manifest.ok) {
    plan.issue('ERROR', 'PREFLIGHT', `raw manifest: ${manifest.matched}/${manifest.entries} match; mismatched ${manifest.mismatched.join(', ') || 0}; missing ${manifest.missing.join(', ') || 0}; unlisted ${manifest.unlisted.join(', ') || 0}`);
  }
  if (expected && manifest.entries !== expected.rawManifestEntries) plan.issue('ERROR', 'PREFLIGHT', `raw manifest lists ${manifest.entries} files, expected ${expected.rawManifestEntries}`);
  const report = validatePlan(plan, { expected });
  return { manifest, inputs, plan, report, files: fingerprint(inputs) };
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

async function dryRunOffline({ root, overlay = null, expected = null, reportDir = null, runBy = 'geo-import offline dry-run' }) {
  const prepared = prepare({ root, overlay, expected });
  const { plan, report, files, manifest } = prepared;
  const batchPublicId = crypto.randomUUID();
  const store = new MemoryStore();
  await store.insertOne('geo_import_batches', batchRow(batchPublicId, files, report, runBy));
  let simulation;
  let verification = null;
  if (!report.ok) {
    simulation = { skipped: 'validation reported errors, so the commit was not simulated' };
  } else {
    try {
      const res = await commitBatch({ store, plan, report, batchPublicId, files });
      simulation = { ok: true, written: res.written };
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

async function dryRunDatabase({ store, root, overlay = null, expected, reportDir, createStaging = false, runBy }) {
  const prepared = prepare({ root, overlay, expected });
  const batchPublicId = crypto.randomUUID();
  const batchId = await store.insertOne('geo_import_batches', batchRow(batchPublicId, prepared.files, prepared.report, runBy));
  let staging = null;
  if (createStaging) {
    await createStagingTables(store);
    staging = await stagePlan(store, batchId, prepared.plan);
  }
  await store.update('geo_import_batches', batchId, { finished_at: nowUtc() });
  const written = writePreview(reportDir, { batchPublicId, mode: `DRY_RUN (database ${store.database})`, generatedAt: nowUtc(), source: root, overlay, manifest: prepared.manifest, files: prepared.files, report: prepared.report, plan: prepared.plan, staging });
  return { ...prepared, batchPublicId, staging, written };
}

async function commitDatabase({ store, root, overlay = null, expected, reportDir, batchPublicId, backupFile }) {
  if (!backupFile || !fs.existsSync(backupFile) || fs.statSync(backupFile).size === 0) {
    throw new Error('a non-empty mysqldump backup file (--backup) taken before the commit is required (proposal §11.3 layer 2)');
  }
  const prepared = prepare({ root, overlay, expected });
  const batch = await store.findOne('geo_import_batches', { public_id: batchPublicId });
  if (batch) await store.update('geo_import_batches', batch.id, { backup_file: backupFile });
  const res = await commitBatch({ store, plan: prepared.plan, report: prepared.report, batchPublicId, files: prepared.files });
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

module.exports = { prepare, dryRunOffline, dryRunDatabase, commitDatabase, verifyDatabase, batchRow };
