'use strict';

/**
 * Builds the first-load plan from the parsed input files (proposal §2, §3,
 * §6, §8). Pure: no I/O, no database. Every planned row is
 *
 *   { table, key, values, refs, trust, file, rowNo, errors, warnings }
 *
 *   key     natural key (string) used to resolve references and detect duplicates
 *   values  column -> exact value (codes stay strings; NULL is null, never '')
 *   refs    column -> { table, key }: FK resolved to an id when the row is applied
 *   trust   trust column -> origin class (see TRUST_ORIGINS); validation refuses
 *           any status the origin does not allow, so nothing uncertain can be
 *           written as VERIFIED
 *   batchKey  only on rows of an approved correction (corrections.js): public_id
 *           of the correction's own batch row
 *
 * Columns filled when the plan is applied (public_id, status, dates,
 * created_batch_id/batch_id) are not set here.
 */

const { parseCode, parseCensusCode, parseCoordinate, SMALLINT_UNSIGNED_MAX, TINYINT_UNSIGNED_MAX } = require('./identifiers');
const { searchKey, cleanText, stripReservationSuffix } = require('./text');
const { COORDINATE_BOUNDS } = require('./constants');
const { VILLAGE_MANDAL_ALIAS } = require('./reviewed-tables');

/** Origin classes and the trust values each may carry (proposal §3). */
const TRUST_ORIGINS = {
  OFFICIAL: ['VERIFIED', 'CONFLICT'], // LGD / CEO code-bearing record or link
  DERIVED_RULE: ['DERIVED'], // documented, reproducible rule over official data + TGRAC GIS
  SINGLE_SOURCE: ['UNVERIFIED'], // one non-authoritative source (TGRAC only)
  INFERRED: ['UNVERIFIED'], // research or inference not yet confirmed
};

const AC_BASIS = 'TGRAC village polygons tagged with this AC; not an official delimitation order';

const VILLAGE_CATEGORY = { Rural: 'RURAL', Urban: 'URBAN', Both: 'BOTH', Unmapped: 'UNMAPPED' };
const INHABITATION = { Inhabitant: 'INHABITED', 'Un-Inhabitant': 'UNINHABITED' };
const MANDAL_TYPE = { 'Rural Mandal': 'RURAL', 'Urban Mandal': 'URBAN' };
const ULB_TYPE = { 'Municipal Corporation': 'MUNICIPAL_CORPORATION', Municipality: 'MUNICIPALITY' };
const PRI_TYPES = { 1: 'Zilla Parishad', 2: 'Mandal Panchayat', 3: 'Grama Panchayat' };
const RESERVATIONS = ['GEN', 'SC', 'ST'];
const MATCHED = 'matched: LGD village code on TGRAC polygon';
const NO_POLYGON = 'no TGRAC polygon';

function makePlan() {
  const tables = {};
  const issues = [];
  const notes = [];
  return {
    tables,
    issues,
    notes,
    add(row) {
      (tables[row.table] = tables[row.table] || []).push(row);
      return row;
    },
    issue(level, code, message, where = {}) {
      issues.push({ level, code, message, file: where.file || null, line: where.line || null });
    },
    note(message) { notes.push(message); },
  };
}

function rowOf(table, key, file, src) {
  return { table, key, values: {}, refs: {}, trust: {}, file: file.rel, rowNo: src ? src.line : null, errors: [], warnings: [] };
}

/** Parses with `fn`; records the error on the row and returns the value (or null). */
function take(row, column, result) {
  if (result.error) row.errors.push(`${column}: ${result.error}`);
  return result.value;
}

function name(row, column, raw, { required = true } = {}) {
  const v = cleanText(raw);
  if (v === null && required) row.errors.push(`${column} is missing`);
  return v;
}

function enumOf(row, column, map, raw) {
  const v = map[raw];
  if (v === undefined) row.errors.push(`${column}: unknown source value ${JSON.stringify(raw)}`);
  return v === undefined ? null : v;
}

function alias(plan, { entityType, entityKey, text, kind, status, origin, basis, source, file, line }) {
  const a = cleanText(text);
  if (a === null) return null;
  const row = rowOf('geo_name_aliases', `${entityType}|${entityKey}|${a}|en`, file, { line });
  Object.assign(row.values, {
    entity_type: entityType, alias: a, alias_search_key: searchKey(a), language: 'en', alias_kind: kind, verification_status: status, basis,
  });
  row.refs.entity_id = { table: entityType, key: entityKey };
  row.refs.source_id = { table: 'geo_sources', key: source };
  row.trust.verification_status = origin;
  return plan.add(row);
}

function review(plan, { type, severity, entityType = null, entityKey = null, file, line = null, sourceRow = null, resolution = null }) {
  const ref = entityKey !== null ? `${entityType}:${entityKey}` : `${file.rel}:${line}`;
  const row = rowOf('geo_review_items', `${type}|${ref}`, file, { line });
  Object.assign(row.values, {
    item_type: type, severity, entity_type: entityType, source_file: file.rel, source_row: sourceRow,
    recommended_resolution: resolution, review_status: 'OPEN', resolution_note: null, resolved_by_user_id: null, resolved_at: null,
  });
  if (entityKey !== null) row.refs.entity_id = { table: entityType, key: entityKey };
  else row.values.entity_id = null;
  return plan.add(row);
}

const src = (code) => ({ table: 'geo_sources', key: code });

/* ------------------------------------------------------------------ */

function buildState(plan, f) {
  // LGD state code 36 is printed in the title of every LGD state export (parse log).
  const row = rowOf('states', '36', f.lgd_districts, null);
  Object.assign(row.values, { lgd_code: '36', name_en: 'Telangana', name_te: null, search_key: 'TELANGANA', verification_status: 'VERIFIED' });
  row.refs.source_id = src('LGD_VILLAGES_XLSX');
  row.trust.verification_status = 'OFFICIAL';
  plan.add(row);
}

function buildDistricts(plan, f) {
  const tgrac = new Map();
  for (const r of f.districts.rows) tgrac.set(r.record.district_lgd_code.trim(), r);
  const seen = new Set();
  for (const s of f.lgd_districts.rows) {
    const rec = s.record;
    const row = rowOf('districts', null, f.lgd_districts, s);
    const code = take(row, 'lgd_code', parseCode(rec.district_lgd_code, { label: 'district LGD code' }));
    row.key = code;
    seen.add(code);
    const t = code ? tgrac.get(code) : undefined;
    if (!t) row.errors.push(`no TGRAC/CEO district row for LGD district ${code} (missing mapping)`);
    const nameEn = name(row, 'name_en', rec.name_en);
    Object.assign(row.values, {
      lgd_code: code,
      census_2011_code: take(row, 'census_2011_code', parseCensusCode(rec.census_2011_code, { width: 3, label: 'district Census-2011 code' })),
      ceo_district_no: t ? take(row, 'ceo_district_no', parseCode(t.record.ceo_district_no, { max: TINYINT_UNSIGNED_MAX, label: 'CEO district number' })) : null,
      short_name: cleanText(rec.short_name),
      name_en: nameEn,
      name_te: t ? cleanText(t.record.name_te) : null,
      search_key: searchKey(nameEn),
      verification_status: 'VERIFIED',
    });
    row.refs.state_id = { table: 'states', key: '36' };
    row.refs.source_id = src('LGD_DISTRICTS_PDF');
    row.trust.verification_status = 'OFFICIAL';
    plan.add(row);
    if (t && nameEn && searchKey(t.record.name_en) !== searchKey(nameEn)) {
      alias(plan, { entityType: 'districts', entityKey: code, text: t.record.name_en, kind: 'SPELLING_VARIANT', status: 'DERIVED', origin: 'DERIVED_RULE',
        basis: 'TGRAC district layer name for the same LGD district code', source: 'TGRAC_L28_DISTRICTS', file: f.districts, line: t.line });
    }
  }
  for (const [code, t] of tgrac) {
    if (!seen.has(code)) plan.issue('ERROR', 'MISSING_MAPPING', `TGRAC/CEO district ${code} is not an LGD district`, { file: f.districts.rel, line: t.line });
  }
}

function buildRevenueDivisions(plan, f) {
  for (const s of f.revenue_divisions.rows) {
    const rec = s.record;
    const row = rowOf('revenue_divisions', null, f.revenue_divisions, s);
    const district = take(row, 'district', parseCode(rec.district_lgd_code, { label: 'district LGD code' }));
    const nameEn = name(row, 'name_en', rec.revenue_division_name);
    row.key = `${district}|${searchKey(nameEn)}`;
    Object.assign(row.values, { lgd_code: null, name_en: nameEn, name_te: null, search_key: searchKey(nameEn), verification_status: 'UNVERIFIED' });
    row.refs.district_id = { table: 'districts', key: district };
    row.refs.source_id = src('TGRAC_L25_REVENUE_DIVISIONS');
    row.trust.verification_status = 'SINGLE_SOURCE';
    plan.add(row);
  }
}

function buildMandals(plan, f, ctx) {
  const lgdByName = new Map(f.lgd_districts.rows.map((r) => [r.record.name_en.trim(), r.record.district_lgd_code.trim()]));
  const subs = new Map();
  for (const s of f.lgd_subdistricts.rows) subs.set(s.record.subdistrict_lgd_code.trim(), s);
  const used = new Set();
  ctx.mandalByTgracName = new Map(); // `${tgrac district name}|${SEARCHKEY(tgrac mandal name)}` -> [lgd code]
  ctx.mandalDistrict = new Map(); // mandal code -> district code
  ctx.mandalTgracName = new Map(); // mandal code -> TGRAC mandal name
  for (const s of f.mandals.rows) {
    const rec = s.record;
    const row = rowOf('mandals', null, f.mandals, s);
    const code = take(row, 'lgd_code', parseCode(rec.lgd_subdistrict_code, { label: 'mandal (sub-district) LGD code' }));
    row.key = code;
    const sub = code ? subs.get(code) : undefined;
    if (!sub) row.errors.push(`LGD sub-district ${code} is not in the LGD sub-district list (missing mapping)`);
    else used.add(code);
    const district = take(row, 'district', parseCode(rec.district_lgd_code, { label: 'district LGD code' }));
    if (sub) {
      const lgdDistrict = lgdByName.get(sub.record.district_name_lgd.trim());
      if (lgdDistrict !== district) row.errors.push(`district ${district} differs from the LGD sub-district list (${sub.record.district_name_lgd} = ${lgdDistrict})`);
      if (cleanText(rec.lgd_name_en) !== cleanText(sub.record.name_en)) row.errors.push('lgd_name_en differs from the LGD sub-district list');
      if (cleanText(rec.lgd_census_2011_code) !== cleanText(sub.record.census_2011_code)) row.errors.push('Census-2011 code differs from the LGD sub-district list');
    }
    const nameEn = sub ? name(row, 'name_en', sub.record.name_en) : null;
    const division = cleanText(rec.revenue_division_name);
    Object.assign(row.values, {
      lgd_code: code,
      census_2011_code: sub ? take(row, 'census_2011_code', parseCensusCode(sub.record.census_2011_code, { width: 5, label: 'mandal Census-2011 code' })) : null,
      mandal_type: enumOf(row, 'mandal_type', MANDAL_TYPE, rec.mandal_type),
      tgrac_objectid: take(row, 'tgrac_objectid', parseCode(rec.tgrac_objectid, { required: false, label: 'TGRAC OBJECTID' })),
      revenue_division_link_status: division ? 'UNVERIFIED' : null,
      name_en: nameEn,
      name_te: cleanText(rec.name_te),
      search_key: searchKey(nameEn),
      verification_status: 'VERIFIED',
    });
    row.refs.district_id = { table: 'districts', key: district };
    if (division) row.refs.revenue_division_id = { table: 'revenue_divisions', key: `${district}|${searchKey(division)}` };
    row.refs.source_id = src('LGD_SUBDISTRICTS_PDF');
    row.trust.verification_status = 'OFFICIAL';
    if (division) row.trust.revenue_division_link_status = 'SINGLE_SOURCE';
    plan.add(row);
    ctx.mandalDistrict.set(code, district);
    ctx.mandalTgracName.set(code, cleanText(rec.name_en));
    const k = `${cleanText(rec.district_name)}|${searchKey(rec.name_en)}`;
    ctx.mandalByTgracName.set(k, [...(ctx.mandalByTgracName.get(k) || []), code]);
    if (nameEn && searchKey(rec.name_en) !== searchKey(nameEn)) {
      alias(plan, { entityType: 'mandals', entityKey: code, text: rec.name_en, kind: 'SPELLING_VARIANT', status: 'DERIVED', origin: 'DERIVED_RULE',
        basis: 'TGRAC mandal layer name reconciled to this LGD sub-district (approved mandal reconciliation)', source: 'TGRAC_L26_MANDALS', file: f.mandals, line: s.line });
    }
  }
  for (const [code, s] of subs) {
    if (!used.has(code)) plan.issue('ERROR', 'MISSING_MAPPING', `LGD sub-district ${code} has no reconciled mandal row`, { file: f.lgd_subdistricts.rel, line: s.line });
  }
}

function buildVillages(plan, f, ctx) {
  const candidates = new Map();
  for (const s of f.rv_without_polygon.rows) candidates.set(s.record.village_lgd_code.trim(), s);
  const conflictCodes = new Set(f.rv_district_conflicts.rows
    .filter((s) => s.record.verdict.startsWith("LGD agrees with the row's district code"))
    .map((s) => s.record.village_lgd_code.trim()));
  ctx.villageAcs = [];
  ctx.villages = new Set();
  for (const s of f.villages.rows) {
    const rec = s.record;
    const row = rowOf('revenue_villages', null, f.villages, s);
    const code = take(row, 'lgd_code', parseCode(rec.village_lgd_code, { label: 'village LGD code' }));
    row.key = code;
    ctx.villages.add(code);
    const mandal = take(row, 'mandal', parseCode(rec.subdistrict_lgd_code, { label: 'sub-district LGD code' }));
    const district = take(row, 'district', parseCode(rec.district_lgd_code, { label: 'district LGD code' }));
    if (mandal && ctx.mandalDistrict.has(mandal) && ctx.mandalDistrict.get(mandal) !== district) {
      row.errors.push(`district ${district} differs from the district of mandal ${mandal}`);
    }
    let boundary = null;
    let objectId = null;
    if (rec.match_status === MATCHED) {
      boundary = 'MATCHED';
      objectId = take(row, 'tgrac_objectid', parseCode(rec.tgrac_objectid, { label: 'TGRAC OBJECTID' }));
    } else if (rec.match_status === NO_POLYGON) {
      if (cleanText(rec.tgrac_objectid) !== null) row.errors.push('tgrac_objectid present on a village without a matched polygon');
      const c = candidates.get(code);
      if (!c) row.errors.push('village without polygon is missing from the without-polygon review file (missing mapping)');
      else boundary = cleanText(c.record.candidate_tgrac_objectids) ? 'CANDIDATE' : 'NONE';
    } else {
      row.errors.push(`match_status: unknown value ${JSON.stringify(rec.match_status)}`);
    }
    const nameEn = name(row, 'name_en', rec.village_name_en);
    const conflict = rec.district_check === 'DIFFERENT';
    if (conflict !== conflictCodes.has(code)) row.errors.push('district_check and the district-conflict review file disagree');
    Object.assign(row.values, {
      lgd_code: code,
      lgd_version: take(row, 'lgd_version', parseCode(rec.village_version, { max: SMALLINT_UNSIGNED_MAX, label: 'LGD version' })),
      census_2011_code: take(row, 'census_2011_code', parseCensusCode(rec.census_2011_code, { width: 6, label: 'village Census-2011 code' })),
      census_2001_code: take(row, 'census_2001_code', parseCensusCode(rec.census_2001_code, { minLen: 1, maxLen: 20, label: 'village Census-2001 code' })),
      village_category: enumOf(row, 'village_category', VILLAGE_CATEGORY, rec.village_category),
      inhabitation: enumOf(row, 'inhabitation', INHABITATION, rec.village_status),
      boundary_status: boundary,
      tgrac_objectid: objectId,
      name_en: nameEn,
      name_te: cleanText(rec.village_name_te),
      search_key: searchKey(nameEn),
      verification_status: conflict ? 'CONFLICT' : 'VERIFIED',
    });
    row.refs.mandal_id = { table: 'mandals', key: mandal };
    row.refs.source_id = src('LGD_VILLAGES_XLSX');
    row.trust.verification_status = 'OFFICIAL';
    plan.add(row);
    const acs = cleanText(rec.ac_nos);
    if (acs) {
      if (boundary !== 'MATCHED') row.errors.push('AC tags on a village without a matched polygon');
      for (const ac of acs.split(';')) ctx.villageAcs.push({ village: code, acRaw: ac, file: f.villages, line: s.line });
    }
  }
}

function buildVillageNameAliases(plan, f, ctx) {
  const villageNames = new Map((plan.tables.revenue_villages || []).map((r) => [r.key, r.values.name_en]));
  for (const s of f.rv_name_differences.rows) {
    const rec = s.record;
    const code = cleanText(rec.village_lgd_code);
    if (!ctx.villages.has(code)) { plan.issue('ERROR', 'MISSING_MAPPING', `name-difference row for unknown village ${code}`, { file: f.rv_name_differences.rel, line: s.line }); continue; }
    const official = villageNames.get(code);
    if (rec.assessment.startsWith('spelling variant')) {
      if (searchKey(rec.tgrac_name_en) !== searchKey(official)) {
        alias(plan, { entityType: 'revenue_villages', entityKey: code, text: rec.tgrac_name_en, kind: 'SPELLING_VARIANT', status: 'DERIVED', origin: 'DERIVED_RULE',
          basis: 'TGRAC village polygon carrying the same LGD village code', source: 'TGRAC_L27_VILLAGES', file: f.rv_name_differences, line: s.line });
      }
    } else if (rec.assessment.startsWith('possible RENAME')) {
      alias(plan, { entityType: 'revenue_villages', entityKey: code, text: rec.tgrac_stored_lgd_name, kind: 'FORMER_NAME', status: 'UNVERIFIED', origin: 'INFERRED',
        basis: 'possible rename: the LGD name stored in TGRAC layer 27 differs from the current LGD name; not confirmed', source: 'TGRAC_L27_VILLAGES', file: f.rv_name_differences, line: s.line });
      review(plan, { type: 'VILLAGE_POSSIBLE_RENAME', severity: 'OPEN', entityType: 'revenue_villages', entityKey: code, file: f.rv_name_differences, line: s.line, sourceRow: rec,
        resolution: 'Confirm the rename with LGD / Revenue Department' });
    } else {
      plan.issue('ERROR', 'UNKNOWN_VALUE', `unknown assessment ${JSON.stringify(rec.assessment)}`, { file: f.rv_name_differences.rel, line: s.line });
    }
  }
}

function buildVillageReviews(plan, f, ctx) {
  const villageRef = (file, s, column = 'village_lgd_code') => {
    const code = cleanText(s.record[column]);
    if (!ctx.villages.has(code)) { plan.issue('ERROR', 'MISSING_MAPPING', `review row for unknown village ${code}`, { file: file.rel, line: s.line }); return null; }
    return code;
  };
  for (const s of f.rv_without_polygon.rows) {
    const code = villageRef(f.rv_without_polygon, s);
    if (code === null) continue;
    const candidate = cleanText(s.record.candidate_tgrac_objectids) !== null;
    review(plan, { type: candidate ? 'VILLAGE_CANDIDATE_BOUNDARY' : 'VILLAGE_NO_BOUNDARY', severity: candidate ? 'OPEN' : 'INFO',
      entityType: 'revenue_villages', entityKey: code, file: f.rv_without_polygon, line: s.line, sourceRow: s.record, resolution: cleanText(s.record.recommended_resolution) });
  }
  for (const s of f.rv_uncoded.rows) {
    const rec = s.record.recommended_resolution;
    let severity = null;
    if (rec.startsWith('Confirm candidate')) severity = 'OPEN';
    else if (rec.startsWith('Keep as non-village')) severity = 'INFO';
    else { plan.issue('ERROR', 'UNKNOWN_VALUE', `unknown recommendation ${JSON.stringify(rec)}`, { file: f.rv_uncoded.rel, line: s.line }); continue; }
    review(plan, { type: 'TGRAC_AREA_UNCODED', severity, file: f.rv_uncoded, line: s.line, sourceRow: s.record, resolution: rec });
  }
  for (const s of f.rv_district_conflicts.rows) {
    const code = villageRef(f.rv_district_conflicts, s);
    if (code === null) continue;
    const v = s.record.verdict;
    if (v.startsWith("LGD agrees with the row's district code")) {
      review(plan, { type: 'VILLAGE_DISTRICT_CONFLICT', severity: 'OPEN', entityType: 'revenue_villages', entityKey: code, file: f.rv_district_conflicts, line: s.line, sourceRow: s.record, resolution: cleanText(s.record.recommended_resolution) });
    } else if (v.startsWith("LGD agrees with the polygon's district")) {
      review(plan, { type: 'TGRAC_STALE_DISTRICT_CODE', severity: 'INFO', entityType: 'revenue_villages', entityKey: code, file: f.rv_district_conflicts, line: s.line, sourceRow: s.record, resolution: cleanText(s.record.recommended_resolution) });
    } else {
      plan.issue('ERROR', 'UNKNOWN_VALUE', `unknown verdict ${JSON.stringify(v)}`, { file: f.rv_district_conflicts.rel, line: s.line });
    }
  }
  for (const s of f.rv_subdistrict_conflicts.rows) {
    const code = villageRef(f.rv_subdistrict_conflicts, s);
    if (code !== null) review(plan, { type: 'VILLAGE_MANDAL_CONFLICT', severity: 'OPEN', entityType: 'revenue_villages', entityKey: code, file: f.rv_subdistrict_conflicts, line: s.line, sourceRow: s.record, resolution: cleanText(s.record.recommended_resolution) });
  }
  for (const s of f.rv_same_name.rows) {
    const code = villageRef(f.rv_same_name, s);
    if (code !== null) review(plan, { type: 'VILLAGE_SAME_NAME_IN_MANDAL', severity: 'INFO', entityType: 'revenue_villages', entityKey: code, file: f.rv_same_name, line: s.line, sourceRow: s.record, resolution: 'The API shows the LGD code beside the name' });
  }
  const gpVillages = ctx.gpVillages;
  const listed = new Set();
  for (const s of f.rv_without_gp.rows) {
    const code = villageRef(f.rv_without_gp, s);
    if (code === null) continue;
    listed.add(code);
    if (gpVillages.has(code)) plan.issue('ERROR', 'INCONSISTENT', `village ${code} is listed without a GP but has a GP link`, { file: f.rv_without_gp.rel, line: s.line });
    const e = s.record.explanation;
    let severity = null;
    if (e.startsWith('urban village') || e === 'uninhabited village') severity = 'INFO';
    else if (e.startsWith('LGD lists no local body')) severity = 'OPEN';
    else { plan.issue('ERROR', 'UNKNOWN_VALUE', `unknown explanation ${JSON.stringify(e)}`, { file: f.rv_without_gp.rel, line: s.line }); continue; }
    review(plan, { type: 'VILLAGE_WITHOUT_GP', severity, entityType: 'revenue_villages', entityKey: code, file: f.rv_without_gp, line: s.line, sourceRow: s.record, resolution: e });
  }
  for (const code of ctx.villages) {
    if (!gpVillages.has(code) && !listed.has(code)) plan.issue('ERROR', 'INCONSISTENT', `village ${code} has no GP and is not in the without-GP review file`, { file: f.rv_without_gp.rel });
  }
}

function buildPri(plan, f, ctx) {
  const zpDistricts = new Map();
  const gpMp = new Map();
  for (const s of f.gps.rows) {
    const zp = cleanText(s.record.zilla_parishad_lgd_code);
    for (const d of String(s.record.district_lgd_codes).split(';')) {
      const dc = cleanText(d);
      if (dc) zpDistricts.set(zp, new Set([...(zpDistricts.get(zp) || []), dc]));
    }
    gpMp.set(cleanText(s.record.gp_lgd_code), cleanText(s.record.mandal_parishad_lgd_code));
  }
  const tableOf = { 1: 'zilla_parishads', 2: 'mandal_parishads', 3: 'gram_panchayats' };
  const parentTable = { 2: 'zilla_parishads', 3: 'mandal_parishads' };
  ctx.gps = new Set();
  for (const s of f.pri.rows) {
    const rec = s.record;
    const type = cleanText(rec.lb_type_code);
    const table = tableOf[type];
    if (!table) { plan.issue('ERROR', 'UNKNOWN_VALUE', `unknown local-body type code ${JSON.stringify(rec.lb_type_code)}`, { file: f.pri.rel, line: s.line }); continue; }
    const row = rowOf(table, null, f.pri, s);
    if (rec.lb_type_name !== PRI_TYPES[type]) row.errors.push(`type code ${type} has type name ${JSON.stringify(rec.lb_type_name)}`);
    const code = take(row, 'lgd_code', parseCode(rec.lb_lgd_code, { label: 'local-body LGD code' }));
    row.key = code;
    const nameEn = name(row, 'name_en', rec.lb_name_en);
    Object.assign(row.values, {
      lgd_code: code,
      lgd_version: take(row, 'lgd_version', parseCode(rec.lb_version, { max: SMALLINT_UNSIGNED_MAX, label: 'LGD version' })),
      name_en: nameEn, name_te: cleanText(rec.lb_name_te), search_key: searchKey(nameEn), verification_status: 'VERIFIED',
    });
    row.refs.source_id = src('LGD_PRI_XLSX');
    row.trust.verification_status = 'OFFICIAL';
    const parent = take(row, 'parent', parseCode(rec.parent_lb_lgd_code, { zeroIsNull: true, required: type !== '1', label: 'parent local-body code' }));
    if (type === '1') {
      if (parent !== null) row.errors.push('a Zilla Parishad must have no parent');
      const districts = zpDistricts.get(code) || new Set();
      if (districts.size !== 1) {
        row.errors.push(`ZP lies in ${districts.size} districts (${[...districts].join(', ') || 'none'}); a DERIVED district link needs exactly 1`);
      }
      const district = districts.size === 1 ? [...districts][0] : null;
      row.values.district_link_status = 'DERIVED';
      row.values.district_link_basis = `All villages of this ZP's gram panchayats lie in LGD district ${district} (LGD village-GP mapping)`;
      row.refs.district_id = { table: 'districts', key: district };
      row.trust.district_link_status = 'DERIVED_RULE';
    } else {
      row.refs[type === '2' ? 'zilla_parishad_id' : 'mandal_parishad_id'] = { table: parentTable[type], key: parent };
    }
    if (type === '3') {
      ctx.gps.add(code);
      if (gpMp.has(code) && gpMp.get(code) !== parent) row.errors.push(`parent MP ${parent} differs from gram_panchayats_lgd.csv (${gpMp.get(code)})`);
      Object.assign(row.values, { hq_latitude: null, hq_longitude: null, hq_location_source: null, hq_location_status: null, hq_tgrac_objectid: null });
    }
    plan.add(row);
  }
}

function buildGpCoordinates(plan, f, ctx) {
  const points = new Map(f.gp_points.rows.map((s) => [cleanText(s.record.tgrac_objectid), s]));
  const gpRows = new Map((plan.tables.gram_panchayats || []).map((r) => [r.key, r]));
  const unique = new Map();
  const duplicate = new Map();
  for (const s of f.gp_point_status.rows) {
    const st = s.record.status;
    const gp = cleanText(s.record.lgd_gp_code);
    if (st === 'matched: village code chain + identical name') {
      unique.set(gp, [...(unique.get(gp) || []), s]);
    } else if (st.startsWith('matched: village code chain + identical name (DUPLICATE')) {
      duplicate.set(gp, [...(duplicate.get(gp) || []), s]);
    } else if (st.startsWith('matched')) {
      plan.issue('ERROR', 'UNKNOWN_VALUE', `unknown matched status ${JSON.stringify(st)}`, { file: f.gp_point_status.rel, line: s.line });
    } else {
      review(plan, { type: 'GP_POINT_UNMATCHED', severity: 'INFO', file: f.gp_point_status, line: s.line, sourceRow: s.record, resolution: st });
    }
  }
  let withCoordinate = 0;
  for (const [gp, list] of unique) {
    const gpRow = gpRows.get(gp);
    if (!gpRow) { plan.issue('ERROR', 'MISSING_MAPPING', `matched point(s) for unknown GP ${gp}`, { file: f.gp_point_status.rel, line: list[0].line }); continue; }
    if (list.length !== 1 || duplicate.has(gp)) {
      // Never pick one of several candidate points: the GP gets no coordinate.
      plan.issue('ERROR', 'AMBIGUOUS', `GP ${gp} has ${list.length + (duplicate.get(gp) || []).length} candidate points outside the DUPLICATE list`, { file: f.gp_point_status.rel, line: list[0].line });
      continue;
    }
    const s = list[0];
    const objectId = cleanText(s.record.tgrac_objectid);
    const p = points.get(objectId);
    if (!p) { plan.issue('ERROR', 'MISSING_MAPPING', `TGRAC point ${objectId} is not in the GP point file`, { file: f.gp_point_status.rel, line: s.line }); continue; }
    const lat = parseCoordinate(p.record.latitude, { min: COORDINATE_BOUNDS.latMin, max: COORDINATE_BOUNDS.latMax, label: 'latitude' });
    const lon = parseCoordinate(p.record.longitude, { min: COORDINATE_BOUNDS.lonMin, max: COORDINATE_BOUNDS.lonMax, label: 'longitude' });
    const bad = lat.error ? lat : lon.error ? lon : null;
    if (bad) {
      const type = bad.kind === 'OUT_OF_BOUNDS' ? 'GP_POINT_OUT_OF_BOUNDS' : 'GP_POINT_NOT_NUMERIC';
      review(plan, { type, severity: 'OPEN', entityType: 'gram_panchayats', entityKey: gp, file: f.gp_points, line: p.line, sourceRow: p.record,
        resolution: `${bad.error}; the GP gets no coordinate until the point is checked` });
      continue;
    }
    Object.assign(gpRow.values, { hq_latitude: lat.value, hq_longitude: lon.value, hq_location_source: 'TGRAC', hq_location_status: 'DERIVED', hq_tgrac_objectid: take(gpRow, 'hq_tgrac_objectid', parseCode(objectId, { label: 'TGRAC OBJECTID' })) });
    gpRow.trust.hq_location_status = 'DERIVED_RULE';
    withCoordinate += 1;
  }
  for (const [gp, list] of duplicate) {
    if (!gpRows.has(gp)) { plan.issue('ERROR', 'MISSING_MAPPING', `duplicate points for unknown GP ${gp}`, { file: f.gp_point_status.rel, line: list[0].line }); continue; }
    const pts = list.map((s) => {
      const p = points.get(cleanText(s.record.tgrac_objectid));
      return { tgrac_objectid: cleanText(s.record.tgrac_objectid), latitude: p ? p.record.latitude : null, longitude: p ? p.record.longitude : null };
    });
    review(plan, { type: 'GP_TWO_CANDIDATE_POINTS', severity: 'OPEN', entityType: 'gram_panchayats', entityKey: gp, file: f.gp_point_status, line: list[0].line,
      sourceRow: { lgd_gp_code: gp, points: pts }, resolution: 'Confirm which TGRAC point is the GP headquarters; no coordinate is imported until then' });
  }
  ctx.gpCoordinates = { withCoordinate, twoCandidatePoints: duplicate.size, matchedGps: unique.size + duplicate.size };
}

function buildGpVillages(plan, f, ctx) {
  ctx.gpVillages = new Set();
  for (const s of f.village_gp_map.rows) {
    const rec = s.record;
    const probe = { errors: [] };
    const gp = take(probe, 'gp_lgd_code', parseCode(rec.gp_lgd_code, { zeroIsNull: true, required: false, label: 'GP LGD code' }));
    const village = take(probe, 'village_lgd_code', parseCode(rec.village_lgd_code, { label: 'village LGD code' }));
    // The census columns of the mapping file must be valid too (U8): they are not loaded, but a malformed code means a damaged file.
    take(probe, 'village_census_2001_code', parseCensusCode(rec.village_census_2001_code, { maxLen: 20, label: 'village Census-2001 code' }));
    if (gp === null) {
      // A village without a GP is a review item only; a damaged row is an error.
      probe.errors.forEach((e) => plan.issue('ERROR', 'MALFORMED', e, { file: f.village_gp_map.rel, line: s.line }));
      continue;
    }
    const row = rowOf('gram_panchayat_villages', `${gp}|${village}|VERIFIED`, f.village_gp_map, s);
    row.errors.push(...probe.errors);
    Object.assign(row.values, { verification_status: 'VERIFIED', basis: 'LGD village-to-gram-panchayat mapping', link_status: 'CURRENT' });
    row.refs.gram_panchayat_id = { table: 'gram_panchayats', key: gp };
    row.refs.revenue_village_id = { table: 'revenue_villages', key: village };
    row.refs.source_id = src('LGD_VILLAGE_GP_XLSX');
    row.trust.verification_status = 'OFFICIAL';
    plan.add(row);
    if (village) ctx.gpVillages.add(village);
  }
}

function buildUlbs(plan, f, ctx) {
  ctx.ulbs = new Set();
  for (const s of f.ulbs.rows) {
    const rec = s.record;
    const row = rowOf('urban_local_bodies', null, f.ulbs, s);
    const code = take(row, 'lgd_code', parseCode(rec.ulb_lgd_code, { label: 'ULB LGD code' }));
    row.key = code;
    ctx.ulbs.add(code);
    const nameEn = name(row, 'name_en', rec.ulb_name_en);
    // U9: "Census 2011 Code" is LGD's type code and is not loaded; ulb_type comes from the type NAME only.
    Object.assign(row.values, {
      lgd_code: code,
      lgd_version: take(row, 'lgd_version', parseCode(rec.ulb_version, { max: SMALLINT_UNSIGNED_MAX, label: 'LGD version' })),
      ulb_type: enumOf(row, 'ulb_type', ULB_TYPE, rec.lb_type_name),
      census_2001_code: take(row, 'census_2001_code', parseCensusCode(rec.census_2001_code, { maxLen: 20, label: 'ULB Census-2001 code' })),
      primary_district_id: null, // U4: only from an official source; none is loaded at first load
      primary_district_source_id: null,
      name_en: nameEn, name_te: cleanText(rec.ulb_name_te), search_key: searchKey(nameEn), verification_status: 'VERIFIED',
    });
    row.refs.source_id = src('LGD_ULBS_XLSX');
    row.trust.verification_status = 'OFFICIAL';
    plan.add(row);
  }
  const lgdNames = new Map((plan.tables.urban_local_bodies || []).map((r) => [r.key, r.values.name_en]));
  for (const s of f.ulbs_reconciled.rows) {
    const rec = s.record;
    const code = cleanText(rec.ulb_lgd_code);
    if (!ctx.ulbs.has(code)) { plan.issue('ERROR', 'MISSING_MAPPING', `reconciled ULB ${code} is not an LGD ULB`, { file: f.ulbs_reconciled.rel, line: s.line }); continue; }
    if (rec.match_status === 'matched: reviewed spelling table' && searchKey(rec.tgrac_name) !== searchKey(lgdNames.get(code))) {
      alias(plan, { entityType: 'urban_local_bodies', entityKey: code, text: rec.tgrac_name, kind: 'SPELLING_VARIANT', status: 'DERIVED', origin: 'DERIVED_RULE',
        basis: 'TGRAC ULB layer name, reviewed spelling table (M2 reconciliation)', source: 'TGRAC_L22_ULBS', file: f.ulbs_reconciled, line: s.line });
    }
  }
  // D3: "GHMC" for LGD 251664 (official name "Hyderabad") is an inference, never VERIFIED.
  if (ctx.ulbs.has('251664')) {
    const line = f.ulbs.rows.find((s) => cleanText(s.record.ulb_lgd_code) === '251664').line;
    alias(plan, { entityType: 'urban_local_bodies', entityKey: '251664', text: 'GHMC', kind: 'ALTERNATE_NAME', status: 'UNVERIFIED', origin: 'INFERRED',
      basis: 'inferred (D3): not confirmed by an authoritative source; internal only', source: 'TGRAC_L22_ULBS', file: f.ulbs, line });
    review(plan, { type: 'GHMC_ALIAS_UNVERIFIED', severity: 'OPEN', entityType: 'urban_local_bodies', entityKey: '251664', file: f.ulbs, line,
      sourceRow: { ulb_lgd_code: '251664', alias: 'GHMC' }, resolution: 'Confirm "GHMC" as a name of LGD 251664 from an authoritative source (D3)' });
  }
  for (const s of f.ulbs_review.rows) {
    const cand = cleanText(s.record.candidate_lgd_code);
    if (cand !== null) {
      if (!ctx.ulbs.has(cand)) { plan.issue('ERROR', 'MISSING_MAPPING', `ULB review candidate ${cand} is not an LGD ULB`, { file: f.ulbs_review.rel, line: s.line }); continue; }
      review(plan, { type: 'ULB_NAME_CANDIDATE', severity: 'OPEN', entityType: 'urban_local_bodies', entityKey: cand, file: f.ulbs_review, line: s.line, sourceRow: s.record, resolution: cleanText(s.record.recommended_resolution) });
    } else {
      review(plan, { type: 'ULB_TGRAC_ONLY', severity: 'OPEN', file: f.ulbs_review, line: s.line, sourceRow: s.record, resolution: cleanText(s.record.recommended_resolution) });
    }
  }
}

function buildWards(plan, f, ctx, research) {
  const perUlb = new Map();
  for (const s of f.wards.rows) {
    const rec = s.record;
    const row = rowOf('ulb_wards', null, f.wards, s);
    const code = take(row, 'lgd_code', parseCode(rec.ward_lgd_code, { label: 'ward LGD code' }));
    row.key = code;
    const ulb = take(row, 'ulb', parseCode(rec.ulb_lgd_code, { label: 'ULB LGD code' }));
    const nameEn = name(row, 'name_en', rec.ward_name);
    Object.assign(row.values, {
      lgd_code: code,
      ward_number: take(row, 'ward_number', parseCode(rec.ward_number, { max: SMALLINT_UNSIGNED_MAX, label: 'ward number' })),
      name_en: nameEn, name_te: null, search_key: searchKey(nameEn), verification_status: 'VERIFIED',
    });
    row.refs.urban_local_body_id = { table: 'urban_local_bodies', key: ulb };
    row.refs.source_id = src('LGD_WARDS_XLSX');
    row.trust.verification_status = 'OFFICIAL';
    plan.add(row);
    perUlb.set(ulb, (perUlb.get(ulb) || 0) + 1);
  }
  for (const s of f.ulbs_reconciled.rows) {
    const code = cleanText(s.record.ulb_lgd_code);
    const expected = cleanText(s.record.ward_count_in_lgd) || '0';
    if (String(perUlb.get(code) || 0) !== expected) plan.issue('ERROR', 'COUNT_MISMATCH', `ULB ${code}: ${perUlb.get(code) || 0} wards loaded, LGD count ${expected}`, { file: f.ulbs_reconciled.rel, line: s.line });
  }
  for (const s of f.ulbs.rows) {
    const code = cleanText(s.record.ulb_lgd_code);
    if (!perUlb.has(code)) review(plan, { type: 'ULB_WITHOUT_WARDS', severity: 'INFO', entityType: 'urban_local_bodies', entityKey: code, file: f.ulbs, line: s.line, sourceRow: s.record, resolution: 'LGD lists no wards for this ULB' });
  }
  buildWardFlags(plan, f, ctx, research);
  ctx.wardIssueRows = f.wards_issues.rows.length;
  ctx.ulbsWithoutWards = [...ctx.ulbs].filter((c) => !perUlb.has(c)).length;
}

/**
 * Ward-numbering review flags (decision F1, 22-12-2026): one OPEN item for
 * every ULB named EITHER by the research list (m2_final_audit.json
 * tasks.8_wards.ulbs_to_check) OR by the ward issue file (wards_issues.csv).
 *
 *   in both lists            WARD_NUMBERING             issues from both sources, each kept as published
 *   research list only       WARD_NUMBERS_MISSING       the numbers the research reports as missing
 *   ward issue file only     WARD_RESEARCH_DISCREPANCY  the file's issues; the difference stays OPEN
 *
 * Nothing here adds, changes or renumbers a ward: each research claim is only
 * CHECKED against the LGD ward file (a "missing" number must be absent, a
 * "repeated" number must occur at least twice). A claim the ward file does
 * not bear out is an ERROR, never silently accepted or dropped.
 */
const WARD_FLAG_RESOLUTION = 'Ward numbers are kept exactly as LGD publishes them; no ward number is added, changed or renumbered. Confirm with the ULB / MAUD and record the outcome here';
const RESEARCH_PATH = 'tasks.8_wards.ulbs_to_check';

function buildWardFlags(plan, f, ctx, research) {
  const researchFile = { rel: research ? research.rel : 'reports/m2_final_audit.json' };
  const list = research && research.json && research.json.tasks && research.json.tasks['8_wards'] ? research.json.tasks['8_wards'].ulbs_to_check : undefined;
  if (!list || typeof list !== 'object') {
    plan.issue('ERROR', 'MISSING_MAPPING', `${researchFile.rel} has no ${RESEARCH_PATH}: the research list of ward-numbering ULBs is required (F1)`, { file: researchFile.rel });
    return;
  }
  const ulbByName = new Map();
  const ulbName = new Map();
  for (const s of f.ulbs.rows) {
    const code = cleanText(s.record.ulb_lgd_code);
    const nm = cleanText(s.record.ulb_name_en);
    ulbByName.set(nm, [...(ulbByName.get(nm) || []), code]);
    ulbName.set(code, nm);
  }
  const numbers = new Map(); // ULB code -> ward number -> count (as published)
  for (const s of f.wards.rows) {
    const u = cleanText(s.record.ulb_lgd_code);
    const n = cleanText(s.record.ward_number);
    if (!numbers.has(u)) numbers.set(u, new Map());
    numbers.get(u).set(n, (numbers.get(u).get(n) || 0) + 1);
  }
  const splitList = (v) => String(v || '').split(';').map((x) => x.trim()).filter(Boolean);

  // research list: exact LGD name -> code (no fuzzy matching)
  const researchByCode = new Map();
  for (const [nm, claim] of Object.entries(list)) {
    const codes = ulbByName.get(cleanText(nm)) || [];
    if (codes.length !== 1) { plan.issue('ERROR', 'MISSING_MAPPING', `research ward ULB ${JSON.stringify(nm)} matches ${codes.length} LGD ULB names exactly`, { file: researchFile.rel }); continue; }
    const code = codes[0];
    const missing = splitList(claim.missing);
    const repeated = splitList(claim.dups);
    const have = numbers.get(code) || new Map();
    for (const n of missing) if (have.has(n)) plan.issue('ERROR', 'INCONSISTENT', `research says ward number ${n} is missing in ${nm} (${code}), but the LGD ward file has it`, { file: researchFile.rel });
    for (const n of repeated) if ((have.get(n) || 0) < 2) plan.issue('ERROR', 'INCONSISTENT', `research says ward number ${n} is repeated in ${nm} (${code}), but the LGD ward file has it ${have.get(n) || 0} time(s)`, { file: researchFile.rel });
    researchByCode.set(code, { name: nm, missing, repeated });
  }

  // ward issue file
  const fileByCode = new Map();
  for (const s of f.wards_issues.rows) {
    const code = cleanText(s.record.ulb_lgd_code);
    if (!ctx.ulbs.has(code)) { plan.issue('ERROR', 'MISSING_MAPPING', `ward issues for unknown ULB ${code}`, { file: f.wards_issues.rel, line: s.line }); continue; }
    fileByCode.set(code, [...(fileByCode.get(code) || []), s]);
  }

  const codes = [...new Set([...researchByCode.keys(), ...fileByCode.keys()])].sort();
  const counts = { both: 0, researchOnly: 0, fileOnly: 0 };
  for (const code of codes) {
    const r = researchByCode.get(code) || null;
    const rows = fileByCode.get(code) || [];
    const issues = [];
    const byIssue = new Map();
    for (const s of rows) byIssue.set(s.record.issue, (byIssue.get(s.record.issue) || 0) + 1);
    for (const [issue, n] of byIssue) issues.push({ issue, source: f.wards_issues.rel, rows: n });
    if (r && r.repeated.length) issues.push({ issue: 'repeated ward numbers', numbers: r.repeated, source: `${researchFile.rel} ${RESEARCH_PATH}` });
    if (r && r.missing.length) issues.push({ issue: 'missing ward numbers', numbers: r.missing, source: `${researchFile.rel} ${RESEARCH_PATH}` });
    let type;
    let explanation;
    if (r && rows.length) {
      type = 'WARD_NUMBERING';
      counts.both += 1;
      explanation = `Ward-numbering problems reported by both the ward issue file (${rows.length} row(s)) and the research list. Every issue is kept as its source classifies it.`;
    } else if (r) {
      type = 'WARD_NUMBERS_MISSING';
      counts.researchOnly += 1;
      explanation = `The research list reports ward number(s) ${r.missing.join(', ')} as missing${r.repeated.length ? ` and ${r.repeated.join(', ')} as repeated` : ''}; the LGD ward file was checked and has no ward with ${r.missing.length > 1 ? 'these numbers' : 'this number'}. A missing number has no ward row, so the ward issue file lists nothing for this ULB.`;
    } else {
      type = 'WARD_RESEARCH_DISCREPANCY';
      counts.fileOnly += 1;
      explanation = `The ward issue file (${f.wards_issues.rel}) lists ${rows.length} row(s) for this ULB, but the research list of ward-numbering ULBs (${researchFile.rel} ${RESEARCH_PATH}) does not name it. The two lists disagree; the importer does not decide which is right. The ward rows are loaded as published.`;
      plan.issue('WARNING', 'RESEARCH_DISCREPANCY', `ULB ${code} (${ulbName.get(code)}) is in ${f.wards_issues.rel} but not in the research list ${RESEARCH_PATH}: flagged ${type} (OPEN), not resolved`, { file: f.wards_issues.rel, line: rows[0].line });
    }
    const sourceRow = {
      ulb_lgd_code: code,
      ulb_name_en: ulbName.get(code),
      issue_type: type,
      issues,
      explanation,
      source_reference: {
        ward_issue_file: rows.length ? { file: f.wards_issues.rel, lines: rows.map((s) => s.line) } : null,
        research_list: r ? { file: researchFile.rel, path: `${RESEARCH_PATH}.${r.name}`, missing: r.missing, repeated: r.repeated } : null,
        lgd_ward_file: f.wards.rel,
      },
      ward_rows: rows.map((s) => s.record),
    };
    const file = rows.length ? f.wards_issues : researchFile;
    review(plan, { type, severity: 'OPEN', entityType: 'urban_local_bodies', entityKey: code, file, line: rows.length ? rows[0].line : null, sourceRow, resolution: WARD_FLAG_RESOLUTION });
  }
  ctx.wardFlags = { ulbs: codes.length, researchList: Object.keys(list).length, issueFileUlbs: fileByCode.size, ...counts };
}

function buildConstituencies(plan, f, ctx) {
  const pcAcs = new Map();
  for (const s of f.pcs.rows) {
    const rec = s.record;
    const row = rowOf('parliamentary_constituencies', null, f.pcs, s);
    const no = take(row, 'pc_no', parseCode(rec.pc_no, { max: TINYINT_UNSIGNED_MAX, label: 'PC number' }));
    row.key = no;
    const reservation = RESERVATIONS.includes(rec.reservation) ? rec.reservation : (row.errors.push(`reservation: unknown value ${JSON.stringify(rec.reservation)}`), null);
    const raw = cleanText(rec.pc_name);
    const nameEn = stripReservationSuffix(raw, reservation);
    if (reservation && reservation !== 'GEN' && nameEn === raw) row.errors.push(`PC name ${JSON.stringify(raw)} lacks the (${reservation}) suffix of its reservation`);
    if (/\((SC|ST)\)\s*$/.test(nameEn || '')) row.errors.push(`PC name ${JSON.stringify(raw)} has a suffix that does not match reservation ${reservation}`);
    Object.assign(row.values, { pc_no: no, reservation, delimitation_order: null, name_en: name(row, 'name_en', nameEn), name_te: null, search_key: searchKey(nameEn), verification_status: 'VERIFIED' });
    row.refs.source_id = src('CEO_PCLIST');
    row.trust.verification_status = 'OFFICIAL';
    plan.add(row);
    pcAcs.set(no, new Set(String(rec.ac_nos).split(';').map((x) => x.trim()).filter(Boolean)));
  }
  const districtByCeo = new Map(f.districts.rows.map((s) => [cleanText(s.record.ceo_district_no), cleanText(s.record.district_lgd_code)]));
  ctx.acs = new Set();
  for (const s of f.acs.rows) {
    const rec = s.record;
    const row = rowOf('assembly_constituencies', null, f.acs, s);
    const no = take(row, 'ac_no', parseCode(rec.ac_no, { max: SMALLINT_UNSIGNED_MAX, label: 'AC number' }));
    row.key = no;
    ctx.acs.add(no);
    const pc = take(row, 'pc_no', parseCode(rec.pc_no, { max: TINYINT_UNSIGNED_MAX, label: 'PC number' }));
    if (pcAcs.has(pc) && !pcAcs.get(pc).has(no)) row.errors.push(`AC ${no} is not in the AC list of PC ${pc}`);
    const ceo = take(row, 'ceo_district_no', parseCode(rec.ceo_district_no, { max: TINYINT_UNSIGNED_MAX, label: 'CEO district number' }));
    const district = districtByCeo.get(ceo) || null;
    if (ceo && !district) row.errors.push(`CEO district ${ceo} is not mapped to an LGD district (missing mapping)`);
    const reservation = RESERVATIONS.includes(rec.reservation) ? rec.reservation : (row.errors.push(`reservation: unknown value ${JSON.stringify(rec.reservation)}`), null);
    const nameEn = name(row, 'name_en', rec.ac_name);
    Object.assign(row.values, { ac_no: no, reservation, delimitation_order: null, name_en: nameEn, name_te: null, search_key: searchKey(nameEn), verification_status: 'VERIFIED' });
    row.refs.parliamentary_constituency_id = { table: 'parliamentary_constituencies', key: pc };
    row.refs.ceo_district_id = { table: 'districts', key: district };
    row.refs.source_id = src('CEO_ELECTORS_SSR_2025');
    row.trust.verification_status = 'OFFICIAL';
    plan.add(row);
    const old = stripReservationSuffix(cleanText(rec.name_as_ceo_aclist_2020), reservation);
    if (old && nameEn && searchKey(old) !== searchKey(nameEn)) {
      alias(plan, { entityType: 'assembly_constituencies', entityKey: no, text: old, kind: 'SPELLING_VARIANT', status: 'VERIFIED', origin: 'OFFICIAL',
        basis: 'Name of the same AC number in the CEO AC list (aclist.pdf, 2020)', source: 'CEO_ACLIST', file: f.acs, line: s.line });
    }
  }
  for (const [pc, acs] of pcAcs) {
    for (const ac of acs) if (!ctx.acs.has(ac)) plan.issue('ERROR', 'MISSING_MAPPING', `PC ${pc} lists unknown AC ${ac}`, { file: f.pcs.rel });
  }
}

function buildAcMappings(plan, f, ctx) {
  const mapping = (table, b, acNo, bKey, count, s, file, source) => {
    const row = rowOf(table, `${acNo}|${bKey}|DERIVED`, file, s);
    Object.assign(row.values, { verification_status: 'DERIVED', basis: AC_BASIS, link_status: 'CURRENT' });
    if (count !== undefined) row.values.village_area_count = count;
    row.refs.assembly_constituency_id = { table: 'assembly_constituencies', key: acNo };
    row.refs[b.col] = { table: b.table, key: bKey };
    row.refs.source_id = src(source);
    row.trust.verification_status = 'DERIVED_RULE';
    return plan.add(row);
  };
  // AC <-> mandal: by mandal CODE (§6.2/§6.3): 690 name pairs -> 689 code pairs.
  const byCode = new Map();
  let tags = 0;
  let caseOnly = 0;
  let reviewedTable = 0;
  for (const s of f.map_ac_mandal.rows) {
    const rec = s.record;
    const probe = { errors: [] };
    const ac = take(probe, 'ac_no', parseCode(rec.ac_no, { max: SMALLINT_UNSIGNED_MAX, label: 'AC number' }));
    const n = take(probe, 'village_polygons', parseCode(rec.village_polygons, { label: 'village polygon count' }));
    const district = cleanText(rec.district_name);
    const k = `${district}|${searchKey(rec.mandal_name)}`;
    let codes = ctx.mandalByTgracName.get(k) || [];
    let viaTable = false;
    if (!codes.length && VILLAGE_MANDAL_ALIAS[k]) {
      // Village-layer spelling -> mandal-layer name: the reviewed table of the approved reconciliation, nothing else.
      codes = ctx.mandalByTgracName.get(`${district}|${searchKey(VILLAGE_MANDAL_ALIAS[k])}`) || [];
      viaTable = true;
    }
    if (codes.length !== 1) probe.errors.push(`mandal ${JSON.stringify(rec.mandal_name)} in ${JSON.stringify(rec.district_name)} resolves to ${codes.length} mandals`);
    if (probe.errors.length) { probe.errors.forEach((e) => plan.issue('ERROR', 'MISSING_MAPPING', e, { file: f.map_ac_mandal.rel, line: s.line })); continue; }
    if (viaTable) reviewedTable += 1;
    else if (ctx.mandalTgracName.get(codes[0]) !== cleanText(rec.mandal_name)) caseOnly += 1; // matched only after case/punctuation folding (e.g. 'wazeed')
    const key = `${ac}|${codes[0]}`;
    const entry = byCode.get(key) || { ac, mandal: codes[0], count: 0, s };
    entry.count += Number(n); // counts are small integers (<= 10,959), exact in a double
    byCode.set(key, entry);
    tags += Number(n);
  }
  for (const e of byCode.values()) mapping('constituency_mandal_mappings', { col: 'mandal_id', table: 'mandals' }, e.ac, e.mandal, String(e.count), e.s, f.map_ac_mandal, 'TGRAC_L27_VILLAGES');
  ctx.acMandal = { nameRows: f.map_ac_mandal.rows.length, codePairs: byCode.size, tags, caseOnlyNameMatches: caseOnly, reviewedTableMatches: reviewedTable };
  // AC <-> district: the AC <-> mandal pairs rolled up through each mandal's district, cross-checked with map_ac_district.csv.
  const rolled = new Map();
  for (const e of byCode.values()) {
    const d = ctx.mandalDistrict.get(e.mandal);
    const key = `${e.ac}|${d}`;
    rolled.set(key, (rolled.get(key) || 0) + e.count);
  }
  const seen = new Set();
  for (const s of f.map_ac_district.rows) {
    const rec = s.record;
    const probe = { errors: [] };
    const ac = take(probe, 'ac_no', parseCode(rec.ac_no, { max: SMALLINT_UNSIGNED_MAX, label: 'AC number' }));
    const d = take(probe, 'district_lgd_code', parseCode(rec.district_lgd_code, { label: 'district LGD code' }));
    const n = take(probe, 'village_polygons', parseCode(rec.village_polygons, { label: 'village polygon count' }));
    const key = `${ac}|${d}`;
    if (!probe.errors.length && String(rolled.get(key)) !== n) probe.errors.push(`AC ${ac} / district ${d}: ${n} areas in map_ac_district.csv, ${rolled.get(key) || 0} rolled up from AC-mandal pairs`);
    if (probe.errors.length) { probe.errors.forEach((e) => plan.issue('ERROR', 'INCONSISTENT', e, { file: f.map_ac_district.rel, line: s.line })); continue; }
    seen.add(key);
    mapping('constituency_district_mappings', { col: 'district_id', table: 'districts' }, ac, d, n, s, f.map_ac_district, 'TGRAC_L27_VILLAGES');
  }
  for (const key of rolled.keys()) if (!seen.has(key)) plan.issue('ERROR', 'INCONSISTENT', `AC-district pair ${key} rolled up from AC-mandal pairs is missing from map_ac_district.csv`, { file: f.map_ac_district.rel });
  // AC <-> village: coded (matched) villages only.
  for (const t of ctx.villageAcs) {
    const probe = { errors: [] };
    const ac = take(probe, 'ac_nos', parseCode(t.acRaw, { max: SMALLINT_UNSIGNED_MAX, label: 'AC number' }));
    if (probe.errors.length) { plan.issue('ERROR', 'MALFORMED', probe.errors[0], { file: t.file.rel, line: t.line }); continue; }
    mapping('constituency_village_mappings', { col: 'revenue_village_id', table: 'revenue_villages' }, ac, t.village, undefined, { line: t.line }, t.file, 'TGRAC_L27_VILLAGES');
  }
}

/** Builds the complete plan. `inputs` is the result of inputs.loadInputs(). */
function buildPlan(inputs) {
  const f = inputs.files;
  const plan = makePlan();
  const ctx = {};
  buildState(plan, f);
  buildDistricts(plan, f);
  buildRevenueDivisions(plan, f);
  buildMandals(plan, f, ctx);
  buildVillages(plan, f, ctx);
  buildPri(plan, f, ctx);
  buildGpCoordinates(plan, f, ctx);
  buildGpVillages(plan, f, ctx);
  buildUlbs(plan, f, ctx);
  buildWards(plan, f, ctx, inputs.research);
  buildConstituencies(plan, f, ctx);
  buildAcMappings(plan, f, ctx);
  buildVillageNameAliases(plan, f, ctx);
  buildVillageReviews(plan, f, ctx);
  plan.stats = {
    gpCoordinates: ctx.gpCoordinates,
    acMandal: ctx.acMandal,
    wardIssueRows: ctx.wardIssueRows,
    wardFlags: ctx.wardFlags || null,
    ulbsWithoutWards: ctx.ulbsWithoutWards,
  };
  return plan;
}

module.exports = { buildPlan, rowOf, alias, review, TRUST_ORIGINS, AC_BASIS };
