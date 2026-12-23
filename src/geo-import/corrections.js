'use strict';

/**
 * Owner-approved corrections that the first load adds to the plan built from
 * the source files.
 *
 * A correction is a JSON file kept byte for byte as it was approved and pinned
 * here by its SHA-256. It adds rows; it never changes a planned row. Its rows
 * belong to the correction's own geo_import_batches row, so the database shows
 * that they do not come from the import itself. They pass the same validation
 * as every other planned row and are written in the same transaction.
 *
 * Any difference from what was approved (file, source files, constituency
 * name, search key, count) is an ERROR and blocks the import; nothing is
 * adjusted to fit.
 */

const fs = require('fs');
const path = require('path');
const { sha256 } = require('./inputs');
const { rowOf, alias, review } = require('./transform');
const { searchKey } = require('./text');
const { SNAPSHOT_DATE } = require('./constants');

const CORRECTIONS = [
  {
    // M2 correction 1 (approved 23-12-2026): CEO spellings of PCs 5, 13, 14 and 16 as UNVERIFIED aliases, each with an OPEN review item.
    id: 'm2-correction-1',
    path: path.join(__dirname, 'corrections', 'm2-correction-1.json'),
    approvedSha256: '7300861d5452c8d2d850cff1179188ab1c53f6ce78d43888b7e097eb3f83e307',
  },
];

const PC = 'parliamentary_constituencies';

/** Reads a correction and the current hashes of the source files it was made from. */
function loadCorrection(spec, { root, inputs }) {
  const buf = fs.readFileSync(spec.path);
  const correction = { ...spec, rel: `src/geo-import/corrections/${path.basename(spec.path)}`, sha256: sha256(buf), json: null, sourceHashes: {} };
  if (correction.sha256 !== spec.approvedSha256) return correction; // reported by addCorrection; the content is not used
  correction.json = JSON.parse(buf.toString('utf8'));
  const loaded = new Map(Object.values(inputs.files).map((f) => [f.rel, f.sha256]));
  for (const { file } of correction.json.batch.files) {
    const p = path.join(root, file);
    correction.sourceHashes[file] = loaded.get(file) || (fs.existsSync(p) ? sha256(fs.readFileSync(p)) : null);
  }
  return correction;
}

/** Every approved field must be in the built row unchanged. `skip`: fields that become references. */
function differingFields(row, approved, skip) {
  return Object.keys(approved).filter((k) => !skip.includes(k) && row.values[k] !== approved[k]);
}

/** Adds the correction's batch row, aliases and review items to the plan. */
function addCorrection(plan, correction) {
  const file = { rel: correction.rel };
  const fail = (message) => plan.issue('ERROR', 'CORRECTION', `${correction.id}: ${message}`, { file: correction.rel });
  if (!correction.json) { fail(`file SHA-256 ${correction.sha256} is not the approved ${correction.approvedSha256}`); return; }
  const { batch, aliases, review_items: items } = correction.json;

  for (const f of batch.files) {
    if (correction.sourceHashes[f.file] !== f.sha256) fail(`source file ${f.file} is not the approved version`);
  }
  if (batch.mode !== 'COMMITTED') fail(`batch mode is ${batch.mode}, not COMMITTED`);
  if (batch.snapshot_date !== SNAPSHOT_DATE) fail(`snapshot date ${batch.snapshot_date} is not ${SNAPSHOT_DATE}`);
  if (batch.counts.geo_name_aliases !== aliases.length || batch.counts.geo_review_items !== items.length) fail('the counts of the batch differ from its rows');

  const batchRow = rowOf('geo_import_batches', batch.public_id, file, null);
  Object.assign(batchRow.values, { validation_report: null, ...batch });
  plan.add(batchRow);

  const pcs = new Map((plan.tables[PC] || []).map((r) => [r.key, r]));
  const sources = new Map((plan.tables.geo_sources || []).map((r) => [r.key, r]));
  const spellings = [...pcs.values()].map((r) => ({ pc: r.key, key: r.values.search_key }))
    .concat((plan.tables.geo_name_aliases || []).filter((r) => r.values.entity_type === PC).map((r) => ({ pc: r.refs.entity_id.key, key: r.values.alias_search_key })));

  for (const a of aliases) {
    const taken = spellings.find((s) => s.key === searchKey(a.alias));
    if (taken) fail(`alias ${JSON.stringify(a.alias)} of PC ${a.pc_no} duplicates a name or alias of PC ${taken.pc}`);
    spellings.push({ pc: a.pc_no, key: searchKey(a.alias) });
    const row = alias(plan, { entityType: PC, entityKey: a.pc_no, text: a.alias, kind: a.alias_kind, status: a.verification_status, origin: 'INFERRED', basis: a.basis, source: a.source_code, file });
    row.batchKey = batch.public_id;
    const changed = differingFields(row, a, ['pc_no', 'source_code']);
    if (changed.length) fail(`alias of PC ${a.pc_no}: ${changed.join(', ')} would not be stored as approved`);
    if (!items.some((i) => i.pc_no === a.pc_no && i.source_row.alias === a.alias)) fail(`alias ${JSON.stringify(a.alias)} of PC ${a.pc_no} has no review item`);
  }
  for (const i of items) {
    const row = review(plan, { type: i.item_type, severity: i.severity, entityType: PC, entityKey: i.pc_no, file: { rel: i.source_file }, sourceRow: i.source_row, resolution: i.recommended_resolution });
    row.batchKey = batch.public_id;
    const changed = differingFields(row, i, ['pc_no']);
    if (changed.length) fail(`review item of PC ${i.pc_no}: ${changed.join(', ')} would not be stored as approved`);
    if (i.severity !== 'OPEN') fail(`review item of PC ${i.pc_no} has severity ${i.severity}, not OPEN`);
    const pc = pcs.get(i.pc_no);
    if (!pc || pc.values.name_en !== i.source_row.canonical_name_en) fail(`the stored name of PC ${i.pc_no} is ${pc ? JSON.stringify(pc.values.name_en) : 'missing'}, not ${JSON.stringify(i.source_row.canonical_name_en)}`);
    const source = sources.get(i.source_row.source_code);
    if (!source || source.values.sha256 !== i.source_row.source_sha256) fail(`source ${i.source_row.source_code} is not the file that PC ${i.pc_no} was checked against`);
  }
}

module.exports = { CORRECTIONS, loadCorrection, addCorrection };
