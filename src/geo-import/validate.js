'use strict';

/**
 * Staging validation (proposal §11.2 step 3, §12). Works on the plan only:
 * no database. Any ERROR blocks the commit; nothing is auto-corrected.
 *
 * Checks, in order:
 *   1. row errors from parsing (malformed identifiers, unknown values, ...)
 *   2. plan-level issues (missing mappings, inconsistent files)
 *   3. NOT NULL, ENUM values, column widths, Telugu text
 *   4. duplicate natural keys and duplicate unique-key values
 *   5. every reference resolves to a planned row (no missing parents)
 *   6. trust guard: each trust value must be allowed for the row's origin,
 *      so nothing uncertain can be written as VERIFIED
 *   7. expected counts, breakdowns, trust counts, relationships, review items
 */

const { BY_NAME, INSERT_ORDER, ENUMS, WIDTHS, WARD_WIDTHS, ALIAS_ENTITY_TYPES, REVIEW_ENTITY_TYPES } = require('./schema');
const { TRUST_ORIGINS } = require('./transform');
const { teluguProblem, charLength } = require('./text');

/** Columns set when the plan is applied, so absent from planned values. */
const APPLY_TIME = new Set(['public_id', 'status', 'valid_from', 'valid_to', 'valid_basis', 'first_seen_on', 'last_seen_on',
  'created_batch_id', 'updated_batch_id', 'batch_id',
  'backup_file', 'started_at', 'finished_at']); // the last three: batch row of a correction

const TRUST_COLUMNS = ['verification_status', 'revenue_division_link_status', 'district_link_status', 'hq_location_status'];

function enumFor(table, column) {
  const t = BY_NAME[table];
  if (column === 'verification_status') return t.kind === 'master' ? ENUMS.verification_status_master : ENUMS.verification_status_link;
  if (['revenue_division_link_status', 'district_link_status', 'hq_location_status'].includes(column)) return ENUMS.verification_status_link;
  if (column === 'entity_type') return table === 'geo_name_aliases' ? ALIAS_ENTITY_TYPES : REVIEW_ENTITY_TYPES;
  return { link_status: ENUMS.link_status, mandal_type: ENUMS.mandal_type, village_category: ENUMS.village_category, inhabitation: ENUMS.inhabitation,
    boundary_status: ENUMS.boundary_status, ulb_type: ENUMS.ulb_type, reservation: ENUMS.reservation, language: ENUMS.language,
    alias_kind: ENUMS.alias_kind, severity: ENUMS.severity, review_status: ENUMS.review_status }[column] || null;
}

function makeReport() {
  const report = { errors: [], warnings: [], checks: [] };
  report.error = (code, message, where = {}) => report.errors.push({ code, message, ...where });
  report.warn = (code, message, where = {}) => report.warnings.push({ code, message, ...where });
  report.check = (name, expected, actual, level = 'ERROR') => {
    const ok = JSON.stringify(expected) === JSON.stringify(actual);
    report.checks.push({ name, expected, actual, ok, level });
    if (!ok) (level === 'ERROR' ? report.error : report.warn)('EXPECTATION', `${name}: expected ${JSON.stringify(expected)}, found ${JSON.stringify(actual)}`);
    return ok;
  };
  return report;
}

const where = (row) => ({ table: row.table, key: row.key, file: row.file, line: row.rowNo });
const countBy = (rows, fn) => rows.reduce((m, r) => { const k = fn(r); m[k] = (m[k] || 0) + 1; return m; }, {});
const sortObj = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));

function rowChecks(plan, report) {
  for (const table of Object.keys(plan.tables)) {
    const def = BY_NAME[table];
    if (!def) { report.error('UNKNOWN_TABLE', `plan has rows for unknown table ${table}`); continue; }
    const widths = table === 'ulb_wards' ? { ...WIDTHS, ...WARD_WIDTHS } : WIDTHS;
    for (const row of plan.tables[table]) {
      for (const e of row.errors) report.error('ROW', e, where(row));
      if (row.key === null || row.key === undefined || String(row.key).split('|').some((p) => p === 'null' || p === '')) {
        report.error('KEY', 'row has no usable natural key', where(row));
      }
      for (const column of def.columns) {
        if (APPLY_TIME.has(column)) continue;
        const isRef = Object.prototype.hasOwnProperty.call(row.refs, column);
        const value = isRef ? row.refs[column].key : row.values[column];
        if (!isRef && !(column in row.values) && !def.fks[column]) report.error('COLUMN', `column ${column} was not built`, where(row));
        if ((value === null || value === undefined) && !def.nullable.includes(column) && !(def.fks[column] && !isRef && def.nullable.includes(column))) {
          report.error('NOT_NULL', `${column} is NULL`, where(row));
        }
        if (value === '') report.error('EMPTY_STRING', `${column} is '' (must be NULL, U7)`, where(row));
        if (isRef || value === null || value === undefined) continue;
        const allowed = enumFor(table, column);
        if (allowed && !allowed.includes(value)) report.error('ENUM', `${column} = ${JSON.stringify(value)} is not one of ${allowed.join(', ')}`, where(row));
        if (widths[column] && typeof value === 'string' && charLength(value) > widths[column]) report.error('WIDTH', `${column} has ${charLength(value)} characters (max ${widths[column]})`, where(row));
      }
      for (const column of Object.keys(row.values)) {
        if (!def.columns.includes(column)) report.error('COLUMN', `column ${column} does not exist in ${table}`, where(row));
      }
      for (const column of Object.keys(row.refs)) {
        if (!def.fks[column] && column !== 'entity_id') report.error('COLUMN', `reference ${column} is not a foreign key of ${table}`, where(row));
      }
      if (row.values.name_te !== undefined && row.values.name_te !== null) {
        const p = teluguProblem(row.values.name_te);
        // Damaged bytes block the import. A source "Telugu name" written in Latin letters is LGD's own
        // published value: it is kept byte-identical and reported, never blanked or rewritten.
        if (p === 'contains no Telugu letters') report.warn('TELUGU_LATIN', `name_te ${JSON.stringify(row.values.name_te)} contains no Telugu letters (kept as published)`, where(row));
        else if (p) report.error('TELUGU', `name_te ${p}`, where(row));
      }
    }
  }
}

function keyChecks(plan, report) {
  const keys = {};
  for (const [table, rows] of Object.entries(plan.tables)) {
    const def = BY_NAME[table];
    const seen = new Map();
    for (const row of rows) {
      if (seen.has(row.key)) report.error('DUPLICATE', `duplicate ${table} key ${row.key} (first at line ${seen.get(row.key).rowNo})`, where(row));
      else seen.set(row.key, row);
    }
    keys[table] = seen;
    for (const cols of def.unique) {
      const usable = cols.filter((c) => c !== 'public_id' && c !== 'is_current');
      if (usable.length !== cols.length && cols.includes('public_id')) continue;
      const map = new Map();
      for (const row of rows) {
        if (cols.includes('is_current') && row.values.link_status !== 'CURRENT') continue;
        const parts = usable.map((c) => (Object.prototype.hasOwnProperty.call(row.refs, c) ? row.refs[c].key : row.values[c]));
        if (parts.some((p) => p === null || p === undefined)) continue; // NULLs never collide in a MySQL unique key
        const k = JSON.stringify(parts);
        if (map.has(k)) report.error('DUPLICATE', `duplicate value for unique key (${usable.join(', ')}) = ${parts.join(', ')}`, where(row));
        else map.set(k, row);
      }
    }
  }
  return keys;
}

function refChecks(plan, report, keys) {
  for (const rows of Object.values(plan.tables)) {
    for (const row of rows) {
      if (row.batchKey !== undefined && !(keys.geo_import_batches && keys.geo_import_batches.has(row.batchKey))) report.error('MISSING_MAPPING', `batch ${row.batchKey} is not planned`, where(row));
      for (const [column, ref] of Object.entries(row.refs)) {
        if (ref.key === null || ref.key === undefined) {
          const def = BY_NAME[row.table];
          if (!def.nullable.includes(column)) report.error('MISSING_MAPPING', `${column}: no ${ref.table} key`, where(row));
          continue;
        }
        if (!keys[ref.table] || !keys[ref.table].has(ref.key)) {
          report.error('MISSING_MAPPING', `${column} -> ${ref.table} ${ref.key} does not exist`, where(row));
        }
      }
    }
  }
}

function trustChecks(plan, report) {
  for (const rows of Object.values(plan.tables)) {
    for (const row of rows) {
      for (const column of TRUST_COLUMNS) {
        const value = row.values[column];
        if (value === undefined || value === null) continue;
        const origin = row.trust[column];
        if (!origin || !TRUST_ORIGINS[origin]) { report.error('TRUST', `${column} = ${value} has no declared origin`, where(row)); continue; }
        if (!TRUST_ORIGINS[origin].includes(value)) {
          report.error('TRUST', `${column} = ${value} is not allowed for a ${origin} origin (allowed: ${TRUST_ORIGINS[origin].join(', ')})`, where(row));
        }
      }
    }
  }
}

/** Relationship facts computed from the plan (§12.2). */
function relationships(plan) {
  const t = (n) => plan.tables[n] || [];
  const group = (rows, a, b) => {
    const m = new Map();
    for (const r of rows) { const k = r.refs[a].key; m.set(k, new Set([...(m.get(k) || []), r.refs[b].key])); }
    return m;
  };
  const acDistricts = group(t('constituency_district_mappings'), 'assembly_constituency_id', 'district_id');
  const acMandals = group(t('constituency_mandal_mappings'), 'assembly_constituency_id', 'mandal_id');
  const mandalAcs = group(t('constituency_mandal_mappings'), 'mandal_id', 'assembly_constituency_id');
  const districtAcs = group(t('constituency_district_mappings'), 'district_id', 'assembly_constituency_id');
  const villageGps = group(t('gram_panchayat_villages'), 'revenue_village_id', 'gram_panchayat_id');
  const gpVillages = group(t('gram_panchayat_villages'), 'gram_panchayat_id', 'revenue_village_id');
  const pcAcs = countBy(t('assembly_constituencies'), (r) => r.refs.parliamentary_constituency_id.key);
  const children = (parentTable, childTable, col) => {
    const used = new Set(t(childTable).map((r) => r.refs[col].key));
    return t(parentTable).filter((r) => used.has(r.key)).length;
  };
  const wardUlbs = new Set(t('ulb_wards').map((r) => r.refs.urban_local_body_id.key));
  return {
    acsPerPc: [...new Set(Object.values(pcAcs))],
    pcsWithAcs: Object.keys(pcAcs).length,
    acsWithMandal: t('assembly_constituencies').filter((r) => acMandals.has(r.key)).length,
    acsWithDistrict: t('assembly_constituencies').filter((r) => acDistricts.has(r.key)).length,
    mandalsWithAc: t('mandals').filter((r) => mandalAcs.has(r.key)).length,
    districtsWithAc: t('districts').filter((r) => districtAcs.has(r.key)).length,
    acsCrossingDistrict: [...acDistricts.values()].filter((s) => s.size > 1).length,
    mandalsSplitBetweenAcs: [...mandalAcs.values()].filter((s) => s.size > 1).length,
    villagesWithSeveralGps: [...villageGps.values()].filter((s) => s.size > 1).length,
    gpsWithSeveralVillages: [...gpVillages.values()].filter((s) => s.size > 1).length,
    districtsWithMandals: children('districts', 'mandals', 'district_id'),
    mandalsWithVillages: children('mandals', 'revenue_villages', 'mandal_id'),
    mpsWithGps: children('mandal_parishads', 'gram_panchayats', 'mandal_parishad_id'),
    gpsWithVillages: t('gram_panchayats').filter((r) => gpVillages.has(r.key)).length,
    ulbsWithoutWards: t('urban_local_bodies').filter((r) => !wardUlbs.has(r.key)).length,
  };
}

/** Counts that the preview reports and that `expected` is compared with. */
function summarize(plan) {
  const t = (n) => plan.tables[n] || [];
  const rows = Object.fromEntries(INSERT_ORDER.map((n) => [n, t(n).length]));
  rows.geo_import_batches += 1; // the import's own batch; planned batch rows belong to corrections
  const gps = t('gram_panchayats');
  const withCoordinate = gps.filter((r) => r.values.hq_latitude !== null && r.values.hq_latitude !== undefined).length;
  const review = t('geo_review_items');
  const aliases = t('geo_name_aliases');
  const trust = {};
  for (const [name, list] of Object.entries(plan.tables)) {
    for (const column of TRUST_COLUMNS) {
      const values = list.map((r) => r.values[column]).filter((v) => v !== undefined && v !== null);
      if (values.length) trust[`${name}.${column}`] = sortObj(countBy(values.map((v) => ({ v })), (x) => x.v));
    }
  }
  return {
    rows,
    corrections: Object.fromEntries(t('geo_import_batches').map((b) => [b.key,
      countBy(Object.values(plan.tables).flat().filter((r) => r.batchKey === b.key), (r) => r.table)])),
    breakdown: {
      'mandals.mandal_type': sortObj(countBy(t('mandals'), (r) => r.values.mandal_type)),
      'revenue_villages.boundary_status': sortObj(countBy(t('revenue_villages'), (r) => r.values.boundary_status)),
      'revenue_villages.verification_status': sortObj(countBy(t('revenue_villages'), (r) => r.values.verification_status)),
      'assembly_constituencies.reservation': sortObj(countBy(t('assembly_constituencies'), (r) => r.values.reservation)),
      'urban_local_bodies.ulb_type': sortObj(countBy(t('urban_local_bodies'), (r) => r.values.ulb_type)),
    },
    gpCoordinates: {
      withCoordinate,
      without: gps.length - withCoordinate,
      notMatched: gps.length - ((plan.stats && plan.stats.gpCoordinates && plan.stats.gpCoordinates.matchedGps) || 0),
      twoCandidatePoints: review.filter((r) => r.values.item_type === 'GP_TWO_CANDIDATE_POINTS').length,
    },
    trust,
    reviewItems: sortObj(countBy(review, (r) => r.values.item_type)),
    reviewSeverity: sortObj(countBy(review, (r) => `${r.values.item_type}.${r.values.severity}`)),
    aliases: sortObj(countBy(aliases, (r) => `${r.values.entity_type}.${r.values.alias_kind}.${r.values.verification_status}`)),
    relationships: relationships(plan),
    acMandal: plan.stats ? plan.stats.acMandal : null,
    wardIssueRows: plan.stats ? plan.stats.wardIssueRows : null,
    wardFlags: plan.stats ? plan.stats.wardFlags : null,
  };
}

function expectationChecks(summary, expected, report) {
  const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj[k] === undefined ? 0 : obj[k]]));
  for (const [table, n] of Object.entries(expected.rows)) report.check(`rows ${table}`, n, summary.rows[table]);
  report.check('rows of approved corrections', expected.corrections, summary.corrections);
  for (const [name, exp] of Object.entries(expected.breakdown)) report.check(`breakdown ${name}`, sortObj(exp), summary.breakdown[name]);
  for (const [k, n] of Object.entries(expected.gpCoordinates)) report.check(`GP coordinates ${k}`, n, summary.gpCoordinates[k]);
  const trustCount = (key, value) => ((summary.trust[key] || {})[value] || 0);
  for (const [k, n] of Object.entries(expected.derived)) {
    const key = k.includes('.') ? k : `${k}.verification_status`;
    report.check(`DERIVED ${key}`, n, trustCount(key, 'DERIVED'));
    report.check(`no VERIFIED in ${key}`, 0, trustCount(key, 'VERIFIED'));
  }
  for (const [k, n] of Object.entries(expected.unverified)) {
    const key = k.includes('.') ? k : `${k}.verification_status`;
    report.check(`UNVERIFIED ${key}`, n, trustCount(key, 'UNVERIFIED'));
  }
  for (const [k, n] of Object.entries(expected.conflict)) report.check(`CONFLICT ${k}`, n, trustCount(`${k}.verification_status`, 'CONFLICT'));
  report.check('AC-mandal area tags (§6.2)', expected.acMandalAreaTags, summary.acMandal ? summary.acMandal.tags : null);
  const r = expected.relationships;
  const rel = summary.relationships;
  report.check('every PC has the same number of ACs', [r.acsPerPc], rel.acsPerPc);
  report.check('ACs crossing a district', r.acsCrossingDistrict, rel.acsCrossingDistrict);
  report.check('mandals split between ACs', r.mandalsSplitBetweenAcs, rel.mandalsSplitBetweenAcs);
  report.check('villages with more than one GP', r.villagesWithSeveralGps, rel.villagesWithSeveralGps);
  report.check('GPs with more than one village', r.gpsWithSeveralVillages, rel.gpsWithSeveralVillages);
  report.check('ULBs without wards', r.ulbsWithoutWards, rel.ulbsWithoutWards);
  report.check('every AC has a mandal', expected.rows.assembly_constituencies, rel.acsWithMandal);
  report.check('every AC has a district', expected.rows.assembly_constituencies, rel.acsWithDistrict);
  report.check('every mandal has an AC', expected.rows.mandals, rel.mandalsWithAc);
  report.check('every district has an AC', expected.rows.districts, rel.districtsWithAc);
  report.check('every district has mandals', expected.rows.districts, rel.districtsWithMandals);
  report.check('every mandal has villages', expected.rows.mandals, rel.mandalsWithVillages);
  report.check('every MP has GPs', expected.rows.mandal_parishads, rel.mpsWithGps);
  report.check('every GP has villages', expected.rows.gram_panchayats, rel.gpsWithVillages);
  report.check('review items per type (§8)', sortObj(expected.reviewItems), pick(summary.reviewItems, Object.keys(sortObj(expected.reviewItems))));
  for (const [k, n] of Object.entries(expected.reviewSeverity)) report.check(`review severity ${k}`, n, summary.reviewSeverity[k] || 0);
  const unexpected = Object.keys(summary.reviewItems).filter((k) => !(k in expected.reviewItems));
  if (unexpected.length) report.error('EXPECTATION', `review item types without an expectation: ${unexpected.join(', ')}`);
  if (expected.wardIssueRows !== undefined) report.check('ward numbering problem rows (§8)', expected.wardIssueRows, summary.wardIssueRows);
  if (expected.wardFlags) {
    const wf = summary.wardFlags || {};
    report.check('ward-numbering ULBs flagged (F1: research list ∪ ward issue file)', expected.wardFlags.ulbs, wf.ulbs);
    report.check('ULBs in the research ward list (m2_final_audit.json)', expected.wardFlags.researchList, wf.researchList);
    report.check('ULBs in the ward issue file (wards_issues.csv)', expected.wardFlags.issueFileUlbs, wf.issueFileUlbs);
  }
}

/** Validates a plan. `expected` = constants.EXPECTED for the real data, or null to skip the count checks. */
function validatePlan(plan, { expected = null } = {}) {
  const report = makeReport();
  for (const i of plan.issues) (i.level === 'ERROR' ? report.error : report.warn)(i.code, i.message, { file: i.file, line: i.line });
  rowChecks(plan, report);
  const keys = keyChecks(plan, report);
  refChecks(plan, report, keys);
  trustChecks(plan, report);
  const summary = summarize(plan);
  if (expected) expectationChecks(summary, expected, report);
  report.summary = summary;
  report.ok = report.errors.length === 0;
  return report;
}

module.exports = { validatePlan, summarize, relationships, TRUST_COLUMNS, APPLY_TIME };
