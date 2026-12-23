'use strict';

/**
 * Pre-flight and input loading (proposal §11.2 steps 1–2). Read-only: this
 * module never writes into the data folder.
 *
 * - verifyRawManifest(): every raw file listed in reports/raw_manifest.json
 *   must still have its recorded size and SHA-256 (110/110 for 21-12-2026).
 * - loadInputs(): reads each cleaned/review CSV as exact text and records its
 *   SHA-256, so a commit can prove it uses the files the dry-run validated.
 *   An optional overlay folder (the U8 output, proposed/u8_2026-12-22) can
 *   supply corrected copies; the preview lists every file taken from it.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseCsv, requireColumns } = require('./csv');

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Every input file, the columns the importer reads from it, and where an overlay copy would live. */
const INPUTS = {
  lgd_districts: { rel: 'cleaned/lgd_districts.csv', cols: ['district_lgd_code', 'name_en', 'short_name', 'census_2011_code'] },
  districts: { rel: 'cleaned/districts.csv', cols: ['district_lgd_code', 'name_en', 'name_te', 'ceo_district_no'] },
  revenue_divisions: { rel: 'cleaned/revenue_divisions.csv', cols: ['revenue_division_name', 'district_lgd_code'] },
  lgd_subdistricts: { rel: 'cleaned/lgd_subdistricts.csv', cols: ['subdistrict_lgd_code', 'name_en', 'district_name_lgd', 'census_2011_code'] },
  mandals: { rel: 'cleaned/mandals_reconciled.csv', cols: ['tgrac_objectid', 'name_en', 'name_te', 'mandal_type', 'revenue_division_name', 'district_name', 'district_lgd_code', 'lgd_subdistrict_code', 'lgd_name_en', 'lgd_census_2011_code', 'lgd_match_method'] },
  villages: { rel: 'cleaned/villages_reconciled.csv', cols: ['village_lgd_code', 'village_version', 'village_name_en', 'village_name_te', 'village_category', 'village_status', 'census_2011_code', 'census_2001_code', 'district_lgd_code', 'subdistrict_lgd_code', 'match_status', 'tgrac_objectid', 'ac_nos', 'district_check'] },
  tgrac_villages: { rel: 'cleaned/villages.csv', cols: ['tgrac_objectid', 'ulb_name'] },
  pri: { rel: 'cleaned/lgd_pri_local_bodies.csv', cols: ['lb_type_code', 'lb_type_name', 'lb_lgd_code', 'lb_version', 'lb_name_en', 'lb_name_te', 'parent_lb_lgd_code'] },
  gps: { rel: 'cleaned/gram_panchayats_lgd.csv', cols: ['gp_lgd_code', 'zilla_parishad_lgd_code', 'district_lgd_codes'] },
  village_gp_map: { rel: 'cleaned/lgd_village_gp_map.csv', cols: ['village_lgd_code', 'gp_lgd_code'] },
  gp_points: { rel: 'cleaned/gram_panchayat_hq_points.csv', cols: ['tgrac_objectid', 'latitude', 'longitude'] },
  gp_point_status: { rel: 'reports/review/gp_tgrac_points_vs_lgd.csv', cols: ['tgrac_objectid', 'lgd_gp_code', 'status'] },
  ulbs: { rel: 'cleaned/lgd_ulbs.csv', cols: ['lb_type_code', 'lb_type_name', 'ulb_lgd_code', 'ulb_version', 'ulb_name_en', 'ulb_name_te', 'census_2001_code'] },
  ulbs_reconciled: { rel: 'cleaned/ulbs_reconciled.csv', cols: ['ulb_lgd_code', 'tgrac_name', 'match_status'] },
  ulbs_review: { rel: 'reports/review/ulbs_review.csv', cols: ['tgrac_name', 'candidate_lgd_code', 'recommended_resolution'] },
  wards: { rel: 'cleaned/lgd_ulb_wards.csv', cols: ['ulb_lgd_code', 'ward_lgd_code', 'ward_number', 'ward_name'] },
  wards_issues: { rel: 'reports/review/wards_issues.csv', cols: ['ulb_lgd_code', 'ward_lgd_code', 'issue'] },
  pcs: { rel: 'cleaned/parliamentary_constituencies.csv', cols: ['pc_no', 'pc_name', 'reservation', 'ac_nos'] },
  acs: { rel: 'cleaned/assembly_constituencies.csv', cols: ['ac_no', 'ac_name', 'reservation', 'name_as_ceo_aclist_2020', 'pc_no', 'ceo_district_no'] },
  map_ac_district: { rel: 'cleaned/map_ac_district.csv', cols: ['ac_no', 'district_lgd_code', 'village_polygons'] },
  map_ac_mandal: { rel: 'cleaned/map_ac_mandal.csv', cols: ['ac_no', 'district_name', 'mandal_name', 'village_polygons'] },
  rv_without_polygon: { rel: 'reports/review/villages_lgd_without_polygon_review.csv', cols: ['village_lgd_code', 'candidate_tgrac_objectids', 'recommended_resolution'] },
  rv_name_differences: { rel: 'reports/review/villages_name_differences.csv', cols: ['village_lgd_code', 'lgd_name_en', 'tgrac_name_en', 'tgrac_stored_lgd_name', 'assessment'] },
  rv_uncoded: { rel: 'reports/review/villages_tgrac_uncoded_review.csv', cols: ['tgrac_objectid', 'recommended_resolution'] },
  rv_district_conflicts: { rel: 'reports/review/villages_district_code_conflicts.csv', cols: ['village_lgd_code', 'verdict', 'recommended_resolution'] },
  rv_subdistrict_conflicts: { rel: 'reports/review/villages_subdistrict_conflicts.csv', cols: ['village_lgd_code', 'recommended_resolution'] },
  rv_same_name: { rel: 'reports/review/villages_lgd_same_name_in_subdistrict.csv', cols: ['village_lgd_code'] },
  rv_without_gp: { rel: 'reports/review/villages_without_gp.csv', cols: ['village_lgd_code', 'explanation'] },
};
const PARSE_LOG = 'logs/lgd_xlsx_parse_log.json';
/**
 * The approved research audit. Only tasks.8_wards.ulbs_to_check is read: the
 * research list of ULBs with ward-number gaps or repeats (decision F1,
 * 22-12-2026). It is hashed like every other input.
 */
const RESEARCH_AUDIT = 'reports/m2_final_audit.json';

/** Where an overlay copy of `rel` would be: cleaned/X -> overlay/X, everything else keeps its relative path. */
function overlayPath(overlay, rel) {
  if (!overlay) return null;
  if (rel.startsWith('cleaned/')) return path.join(overlay, rel.slice('cleaned/'.length));
  if (rel === PARSE_LOG) return path.join(overlay, 'lgd_xlsx_parse_log.json');
  return path.join(overlay, rel);
}

function resolve(root, overlay, rel) {
  const o = overlayPath(overlay, rel);
  if (o && fs.existsSync(o)) return { path: o, fromOverlay: true };
  return { path: path.join(root, rel), fromOverlay: false };
}

/** Pre-flight step 1: raw files vs reports/raw_manifest.json (size + SHA-256). */
function verifyRawManifest(root, { excludeDirs = ['raw/tgrac-gis/layer_10_gram_panchayat_hq'] } = {}) {
  const manifestPath = path.join(root, 'reports', 'raw_manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const entries = manifest.raw_files || [];
  const result = { manifestPath, entries: entries.length, matched: 0, mismatched: [], missing: [], unlisted: [] };
  const listed = new Set();
  for (const e of entries) {
    listed.add(e.path);
    const p = path.join(root, e.path);
    if (!fs.existsSync(p)) { result.missing.push(e.path); continue; }
    const buf = fs.readFileSync(p);
    if (buf.length === e.bytes && sha256(buf) === e.sha256) result.matched += 1;
    else result.mismatched.push(e.path);
  }
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const rel = path.relative(root, full).split(path.sep).join('/');
      if (excludeDirs.some((x) => rel === x || rel.startsWith(`${x}/`))) continue;
      if (fs.statSync(full).isDirectory()) walk(full);
      else if (!listed.has(rel)) result.unlisted.push(rel);
    }
  };
  const rawDir = path.join(root, 'raw');
  if (fs.existsSync(rawDir)) walk(rawDir);
  result.ok = result.matched === entries.length && !result.mismatched.length && !result.missing.length && !result.unlisted.length;
  result.byPath = Object.fromEntries(entries.map((e) => [e.path, e]));
  return result;
}

/** Pre-flight step 2: read every input as exact text and hash it. */
function loadInputs(root, overlay = null) {
  const files = {};
  for (const [id, spec] of Object.entries(INPUTS)) {
    const where = resolve(root, overlay, spec.rel);
    const buf = fs.readFileSync(where.path);
    const parsed = parseCsv(buf.toString('utf8'), spec.rel);
    requireColumns(parsed, spec.cols, spec.rel);
    files[id] = { id, rel: spec.rel, path: where.path, fromOverlay: where.fromOverlay, sha256: sha256(buf), bytes: buf.length, header: parsed.header, rows: parsed.rows };
  }
  const logWhere = resolve(root, overlay, PARSE_LOG);
  const logBuf = fs.readFileSync(logWhere.path);
  const parseLog = { rel: PARSE_LOG, path: logWhere.path, fromOverlay: logWhere.fromOverlay, sha256: sha256(logBuf), json: JSON.parse(logBuf.toString('utf8')) };
  const researchWhere = resolve(root, overlay, RESEARCH_AUDIT);
  const researchBuf = fs.readFileSync(researchWhere.path);
  const research = { rel: RESEARCH_AUDIT, path: researchWhere.path, fromOverlay: researchWhere.fromOverlay, sha256: sha256(researchBuf), json: JSON.parse(researchBuf.toString('utf8')) };
  return { root, overlay, files, parseLog, research };
}

/** File fingerprints recorded in the batch (and re-checked by commit). */
function fingerprint(inputs, corrections = []) {
  const out = Object.values(inputs.files).map((f) => ({ id: f.id, file: f.rel, fromOverlay: f.fromOverlay, path: f.path, sha256: f.sha256, rows: f.rows.length }));
  out.push({ id: 'parse_log', file: inputs.parseLog.rel, fromOverlay: inputs.parseLog.fromOverlay, path: inputs.parseLog.path, sha256: inputs.parseLog.sha256, rows: null });
  if (inputs.research) out.push({ id: 'research_audit', file: inputs.research.rel, fromOverlay: inputs.research.fromOverlay, path: inputs.research.path, sha256: inputs.research.sha256, rows: null });
  for (const c of corrections) out.push({ id: c.id, file: c.rel, fromOverlay: false, path: c.path, sha256: c.sha256, rows: null });
  return out;
}

module.exports = { INPUTS, RESEARCH_AUDIT, verifyRawManifest, loadInputs, fingerprint, sha256, overlayPath };
