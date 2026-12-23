'use strict';

/**
 * geo:verify (proposal §11.2 step 7, §12.4). Compares what a committed batch
 * wrote, with its approved corrections, with the plan rebuilt from the same
 * files, field by field.
 * Read-only on the store.
 */

const { BY_NAME } = require('./schema');
const { GEO_TABLES, batchColumn } = require('./commit');
const { APPLY_TIME } = require('./validate');

/** Canonical text for a value as MySQL or the memory store returns it. */
function canon(column, v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'object' && !(v instanceof Date)) return JSON.stringify(sortDeep(typeof v === 'string' ? JSON.parse(v) : v));
  if (typeof v === 'string' && (column === 'source_row' || column === 'counts' || column === 'files')) {
    try { return JSON.stringify(sortDeep(JSON.parse(v))); } catch { return v; }
  }
  let s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
  if (/^-?\d+\.\d+$/.test(s)) s = s.replace(/0+$/, '').replace(/\.$/, ''); // DECIMAL(16,13) is returned zero-padded
  return s;
}

function sortDeep(x) {
  if (Array.isArray(x)) return x.map(sortDeep);
  if (x && typeof x === 'object') return Object.fromEntries(Object.keys(x).sort().map((k) => [k, sortDeep(x[k])]));
  return x;
}

/** id -> natural key for every master table (and geo_sources) the batch wrote. */
async function keyIndex(store, batchId) {
  const idToKey = {};
  for (const table of GEO_TABLES) {
    if (BY_NAME[table].kind !== 'master' && table !== 'geo_sources') continue;
    const map = new Map();
    for (const r of await store.rows(table, { [batchColumn(table)]: batchId })) {
      let key;
      if (table === 'geo_sources') key = r.code;
      else if (table === 'revenue_divisions') key = `${idToKey.districts.get(r.district_id)}|${r.search_key}`;
      else if (table === 'parliamentary_constituencies') key = String(r.pc_no);
      else if (table === 'assembly_constituencies') key = String(r.ac_no);
      else key = String(r.lgd_code);
      map.set(r.id, key);
    }
    idToKey[table] = map;
  }
  return idToKey;
}

async function verifyBatch({ store, batchPublicId, plan, report }) {
  const result = { checks: [], differences: [], ok: true };
  const check = (name, expected, actual) => {
    const ok = JSON.stringify(expected) === JSON.stringify(actual);
    result.checks.push({ name, expected, actual, ok });
    if (!ok) result.ok = false;
  };
  const batch = await store.findOne('geo_import_batches', { public_id: batchPublicId });
  if (!batch) { check('batch exists', true, false); return result; }
  check('batch mode', 'COMMITTED', batch.mode);
  const batchIds = new Map([[undefined, batch.id]]); // batchKey -> id
  for (const p of plan.tables.geo_import_batches || []) {
    const s = await store.findOne('geo_import_batches', { public_id: p.key });
    check(`correction batch ${p.key}`, 'COMMITTED', s ? s.mode : null);
    if (!s) continue;
    batchIds.set(p.key, s.id);
    for (const [column, value] of Object.entries(p.values)) {
      if (!APPLY_TIME.has(column) && canon(column, value) !== canon(column, s[column])) result.differences.push({ table: p.table, key: p.key, column, planned: value, stored: s[column] });
    }
  }
  const allIds = [...batchIds.values()];
  const idToKey = await keyIndex(store, batch.id);
  for (const table of GEO_TABLES) {
    const stored = await store.rows(table, { [batchColumn(table)]: allIds });
    const planned = plan.tables[table] || [];
    check(`rows ${table}`, planned.length, stored.length);
    const def = BY_NAME[table];
    const keyOfStored = (r) => {
      if (idToKey[table]) return idToKey[table].get(r.id);
      if (table === 'geo_name_aliases') return `${r.entity_type}|${idToKey[r.entity_type].get(r.entity_id)}|${r.alias}|${r.language}`;
      if (table === 'geo_review_items') {
        const ref = r.entity_type ? `${r.entity_type}:${idToKey[r.entity_type].get(r.entity_id)}` : null;
        return ref ? `${r.item_type}|${ref}` : null;
      }
      const [a, b] = Object.keys(def.fks).filter((c) => !['source_id', 'created_batch_id', 'updated_batch_id'].includes(c));
      return `${idToKey[def.fks[a]].get(r[a])}|${idToKey[def.fks[b]].get(r[b])}|${r.verification_status}`;
    };
    const byKey = new Map();
    const bySourceRow = (file, row) => `${file}|${canon('source_row', row)}`;
    for (const r of stored) {
      const k = keyOfStored(r);
      byKey.set(k === null ? bySourceRow(r.source_file, r.source_row) : k, r);
    }
    let compared = 0;
    for (const p of planned) {
      const s = table === 'geo_review_items' && p.values.entity_type === null ? byKey.get(bySourceRow(p.values.source_file, p.values.source_row)) : byKey.get(p.key);
      if (!s) { result.differences.push({ table, key: p.key, problem: 'missing' }); continue; }
      for (const [column, value] of Object.entries(p.values)) {
        if (APPLY_TIME.has(column)) continue;
        if (canon(column, value) !== canon(column, s[column])) result.differences.push({ table, key: p.key, column, planned: value, stored: s[column] });
      }
      if (String(s[batchColumn(table)]) !== String(batchIds.get(p.batchKey))) result.differences.push({ table, key: p.key, column: batchColumn(table), planned: p.batchKey || batchPublicId, stored: s[batchColumn(table)] });
      for (const [column, ref] of Object.entries(p.refs)) {
        if ((column === 'source_id' && !p.batchKey) || column === 'entity_id') continue;
        const storedKey = ref.key === null ? null : (idToKey[ref.table] ? idToKey[ref.table].get(s[column]) : undefined);
        if (ref.key !== null && storedKey !== ref.key) result.differences.push({ table, key: p.key, column, planned: ref.key, stored: storedKey });
      }
      compared += 1;
    }
    check(`${table}: rows compared field by field`, planned.length, compared);
  }
  check('field-by-field differences', 0, result.differences.length);
  for (const [key, expected] of Object.entries(report.summary.trust)) {
    const [table, column] = key.split('.');
    const actual = await store.groupCount(table, column, { [batchColumn(table)]: allIds });
    check(`trust ${key}`, sortDeep(expected), sortDeep(actual));
  }
  check('review items still OPEN', (plan.tables.geo_review_items || []).length, await store.count('geo_review_items', { batch_id: allIds, review_status: 'OPEN' }));
  return result;
}

module.exports = { verifyBatch, canon };
