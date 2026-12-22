'use strict';

/**
 * A small, internally consistent synthetic M2 dataset for the geo-import
 * tests. Every name and code here is invented test data (codes 9xxxxx /
 * names "Testpur", ...): it is never loaded anywhere and never written to the
 * real data folder. build(dir, mutate) writes the folder layout the importer
 * reads, including raw files and a raw manifest.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { SOURCES } = require('../../src/geo-import/sources');

const TE = 'పరీక్ష'; // Telugu test word

function csv(rows) {
  const header = Object.keys(rows[0]);
  const q = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `${[header.join(','), ...rows.map((r) => header.map((h) => q(r[h])).join(','))].join('\n')}\n`;
}

/** Header-only CSV for an empty review file. */
function emptyCsv(header) { return `${header.join(',')}\n`; }

function baseData() {
  const d = {};
  d.lgd_districts = [
    { lgd_serial: 1, district_lgd_code: '901', name_en: 'Testpur', short_name: 'TST', census_2011_code: '532', pesa_status: '' },
    { lgd_serial: 2, district_lgd_code: '902', name_en: 'Otherpur', short_name: 'OTH', census_2011_code: '', pesa_status: '' },
  ];
  d.districts = [
    { district_lgd_code: '901', name_en: 'Testpoor', name_te: `${TE} 1`, census_2011_code: '532', ceo_district_no: '1', source: 'test' },
    { district_lgd_code: '902', name_en: 'Otherpur', name_te: `${TE} 2`, census_2011_code: '', ceo_district_no: '2', source: 'test' },
  ];
  d.revenue_divisions = [
    { revenue_division_name: 'Testpur', district_name: 'Testpoor', district_lgd_code: '901', source: 'test' },
    { revenue_division_name: 'Otherpur', district_name: 'Otherpur', district_lgd_code: '902', source: 'test' },
  ];
  d.lgd_subdistricts = [
    { lgd_serial: 1, subdistrict_lgd_code: '9101', name_en: 'Alpha', district_name_lgd: 'Testpur', census_2011_code: '04305', census_2001_code_in_district: '' },
    { lgd_serial: 2, subdistrict_lgd_code: '9102', name_en: 'Beta', district_name_lgd: 'Otherpur', census_2011_code: '', census_2001_code_in_district: '' },
  ];
  d.mandals = [
    { tgrac_objectid: '1', name_en: 'Alfa', name_te: `${TE} అ`, mandal_type: 'Rural Mandal', revenue_division_name: 'Testpur', district_name: 'Testpoor', district_lgd_code: '901', lgd_subdistrict_code: '9101', lgd_name_en: 'Alpha', lgd_census_2011_code: '04305', lgd_match_method: '2' },
    { tgrac_objectid: '2', name_en: 'Beta', name_te: `${TE} బ`, mandal_type: 'Urban Mandal', revenue_division_name: 'Otherpur', district_name: 'Otherpur', district_lgd_code: '902', lgd_subdistrict_code: '9102', lgd_name_en: 'Beta', lgd_census_2011_code: '', lgd_match_method: '1' },
  ];
  const village = (code, mandal, district, extra) => ({
    village_lgd_code: code, village_version: '1', village_name_en: `Village ${code}`, village_name_te: `${TE} ${code}`, village_category: 'Rural',
    village_status: 'Inhabitant', census_2011_code: '', census_2001_code: '', district_lgd_code: district, subdistrict_lgd_code: mandal,
    match_status: 'no TGRAC polygon', tgrac_objectid: '', ac_nos: '', district_check: '', ...extra,
  });
  d.villages = [
    village('990001', '9101', '901', { census_2011_code: '990001', census_2001_code: '40102000', match_status: 'matched: LGD village code on TGRAC polygon', tgrac_objectid: '11', ac_nos: '1', district_check: 'same' }),
    village('990002', '9101', '901', { census_2011_code: '990002', census_2001_code: '0', match_status: 'matched: LGD village code on TGRAC polygon', tgrac_objectid: '12', ac_nos: '1;2', district_check: 'same' }),
    village('990003', '9102', '902', { village_category: 'Urban', match_status: 'matched: LGD village code on TGRAC polygon', tgrac_objectid: '13', ac_nos: '2', district_check: 'DIFFERENT' }),
    village('990004', '9102', '902', {}),
    village('990005', '9102', '902', { village_status: 'Un-Inhabitant' }),
  ];
  d.tgrac_villages = [{ tgrac_objectid: '11', ulb_name: '' }];
  d.pri = [
    { lb_type_code: '1', lb_type_name: 'Zilla Parishad', lb_lgd_code: '7001', lb_version: '3', lb_name_en: 'Testpur', lb_name_te: `${TE} జ`, parent_lb_lgd_code: '0', source: 'test' },
    { lb_type_code: '2', lb_type_name: 'Mandal Panchayat', lb_lgd_code: '7101', lb_version: '2', lb_name_en: 'Alpha', lb_name_te: `${TE} మ`, parent_lb_lgd_code: '7001', source: 'test' },
    { lb_type_code: '3', lb_type_name: 'Grama Panchayat', lb_lgd_code: '7201', lb_version: '1', lb_name_en: 'Gp One', lb_name_te: `${TE} గ`, parent_lb_lgd_code: '7101', source: 'test' },
    { lb_type_code: '3', lb_type_name: 'Grama Panchayat', lb_lgd_code: '7202', lb_version: '1', lb_name_en: 'Gp Two', lb_name_te: `${TE} గ2`, parent_lb_lgd_code: '7101', source: 'test' },
  ];
  d.gps = [
    { gp_lgd_code: '7201', zilla_parishad_lgd_code: '7001', mandal_parishad_lgd_code: '7101', district_lgd_codes: '901' },
    { gp_lgd_code: '7202', zilla_parishad_lgd_code: '7001', mandal_parishad_lgd_code: '7101', district_lgd_codes: '901' },
  ];
  d.village_gp_map = [
    { village_lgd_code: '990001', village_census_2001_code: '40102000', gp_lgd_code: '7201' },
    { village_lgd_code: '990002', village_census_2001_code: '', gp_lgd_code: '7201' },
    { village_lgd_code: '990002', village_census_2001_code: '', gp_lgd_code: '7202' },
    { village_lgd_code: '990003', village_census_2001_code: '', gp_lgd_code: '0' },
    { village_lgd_code: '990004', village_census_2001_code: '', gp_lgd_code: '0' },
    { village_lgd_code: '990005', village_census_2001_code: '', gp_lgd_code: '0' },
  ];
  d.gp_points = [
    { tgrac_objectid: '501', latitude: '18.4648757571776', longitude: '80.0886472337073' },
    { tgrac_objectid: '502', latitude: '17.1', longitude: '79.2' },
  ];
  d.gp_point_status = [
    { tgrac_objectid: '501', lgd_gp_code: '7201', status: 'matched: village code chain + identical name' },
    { tgrac_objectid: '502', lgd_gp_code: '', status: 'review: village found, GP name differs' },
  ];
  d.ulbs = [
    { lb_type_code: '4', lb_type_name: 'Municipal Corporation', ulb_lgd_code: '251664', ulb_version: '10', ulb_name_en: 'Hyderabad', ulb_name_te: `${TE} హ`, census_2001_code: '802918', census_2011_code: '4' },
    { lb_type_code: '5', lb_type_name: 'Municipality', ulb_lgd_code: '960001', ulb_version: '1', ulb_name_en: 'Testpet', ulb_name_te: `${TE} ట`, census_2001_code: '', census_2011_code: '5' },
    { lb_type_code: '5', lb_type_name: 'Municipality', ulb_lgd_code: '960002', ulb_version: '1', ulb_name_en: 'Gappur', ulb_name_te: `${TE} గ`, census_2001_code: '', census_2011_code: '5' },
    { lb_type_code: '5', lb_type_name: 'Municipality', ulb_lgd_code: '960003', ulb_version: '1', ulb_name_en: 'Namepur', ulb_name_te: `${TE} న`, census_2001_code: '', census_2011_code: '5' },
  ];
  d.ulbs_reconciled = [
    { ulb_lgd_code: '251664', tgrac_name: 'Hyderabad', match_status: 'matched: identical name', ward_count_in_lgd: '2' },
    { ulb_lgd_code: '960001', tgrac_name: 'Test Pet Town', match_status: 'matched: reviewed spelling table', ward_count_in_lgd: '0' },
    { ulb_lgd_code: '960002', tgrac_name: 'Gappur', match_status: 'matched: identical name', ward_count_in_lgd: '2' },
    { ulb_lgd_code: '960003', tgrac_name: 'Namepur', match_status: 'matched: identical name', ward_count_in_lgd: '2' },
  ];
  d.ulbs_review = [{ tgrac_name: 'Onlytgrac', candidate_lgd_code: '', recommended_resolution: 'Check with MAUD' }];
  d.wards = [
    { ulb_lgd_code: '251664', ward_lgd_code: '880001', ward_number: '1', ward_name: 'Ward No.1' },
    { ulb_lgd_code: '251664', ward_lgd_code: '880002', ward_number: '1  ', ward_name: 'Ward No.2' },
    // Gappur: ward number 2 is absent (a gap; nothing in the ward issue file)
    { ulb_lgd_code: '960002', ward_lgd_code: '880011', ward_number: '1', ward_name: 'Ward No.1' },
    { ulb_lgd_code: '960002', ward_lgd_code: '880013', ward_number: '3', ward_name: 'Ward No.3' },
    // Namepur: the number in the name differs from the ward number (ward issue file only)
    { ulb_lgd_code: '960003', ward_lgd_code: '880021', ward_number: '1', ward_name: 'Ward No.1' },
    { ulb_lgd_code: '960003', ward_lgd_code: '880022', ward_number: '2', ward_name: 'Ward No.7' },
  ];
  d.wards_issues = [
    { ulb_lgd_code: '251664', ward_lgd_code: '880002', issue: 'duplicate ward number in ULB' },
    { ulb_lgd_code: '960003', ward_lgd_code: '880022', issue: 'number in ward name differs from ward number' },
  ];
  // Research list of ward-numbering ULBs (reports/m2_final_audit.json, tasks.8_wards.ulbs_to_check)
  d.research_ulbs_to_check = { Hyderabad: { dups: '1', missing: '' }, Gappur: { dups: '', missing: '2' } };
  d.pcs = [{ pc_no: '1', pc_name: 'Testpur (ST)', reservation: 'ST', ac_nos: '1;2' }];
  d.acs = [
    { ac_no: '1', ac_name: 'Alpha', reservation: 'GEN', name_as_ceo_aclist_2020: 'Alpha', pc_no: '1', ceo_district_no: '1' },
    { ac_no: '2', ac_name: 'Betapur', reservation: 'SC', name_as_ceo_aclist_2020: 'Betapuram(SC)', pc_no: '1', ceo_district_no: '2' },
  ];
  d.map_ac_district = [
    { ac_no: '1', district_lgd_code: '901', village_polygons: '2' },
    { ac_no: '2', district_lgd_code: '901', village_polygons: '1' },
    { ac_no: '2', district_lgd_code: '902', village_polygons: '1' },
  ];
  d.map_ac_mandal = [
    { ac_no: '1', district_name: 'Testpoor', mandal_name: 'Alfa', village_polygons: '2' },
    { ac_no: '2', district_name: 'Testpoor', mandal_name: 'alfa', village_polygons: '1' },
    { ac_no: '2', district_name: 'Otherpur', mandal_name: 'Beta', village_polygons: '1' },
  ];
  d.rv_without_polygon = [
    { village_lgd_code: '990004', candidate_tgrac_objectids: '77', recommended_resolution: 'Confirm the candidate polygon, then add the LGD code to it' },
    { village_lgd_code: '990005', candidate_tgrac_objectids: '', recommended_resolution: 'Import from LGD without a polygon' },
  ];
  d.rv_name_differences = [
    { village_lgd_code: '990001', lgd_name_en: 'Village 990001', tgrac_name_en: 'Vilage 990001', tgrac_stored_lgd_name: 'Village 990001', assessment: 'spelling variant (same code, so same village)' },
  ];
  d.rv_uncoded = [{ tgrac_objectid: '99', recommended_resolution: 'Keep as non-village / unverified polygon; do not import as a revenue village' }];
  d.rv_district_conflicts = [{ village_lgd_code: '990003', verdict: "LGD agrees with the row's district code: polygon lies elsewhere", recommended_resolution: 'Confirm' }];
  d.rv_subdistrict_conflicts = null;
  d.rv_same_name = null;
  d.rv_without_gp = [
    { village_lgd_code: '990003', explanation: 'urban village: covered by a ULB, not a GP' },
    { village_lgd_code: '990004', explanation: 'LGD lists no local body (category Rural)' },
    { village_lgd_code: '990005', explanation: 'uninhabited village' },
  ];
  return d;
}

const { INPUTS } = require('../../src/geo-import/inputs');

/** Writes the fixture. mutate(data) may change rows before writing. Returns the root folder. */
function build(dir, mutate = null) {
  const data = baseData();
  if (mutate) mutate(data);
  for (const [id, spec] of Object.entries(INPUTS)) {
    const file = path.join(dir, spec.rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const rows = data[id];
    fs.writeFileSync(file, rows && rows.length ? csv(rows) : emptyCsv(spec.cols), 'utf8');
  }
  fs.mkdirSync(path.join(dir, 'logs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'logs', 'lgd_xlsx_parse_log.json'), JSON.stringify({ files: [{ file: 'Villageof_Specific_State_test.xlsx', rows_written: data.villages.length }] }), 'utf8');
  const entries = [];
  for (const s of SOURCES) {
    const isFolder = s.raw.startsWith('raw/tgrac-gis/attributes_');
    const rel = isFolder ? `${s.raw}/page_000.json` : s.raw;
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const body = Buffer.from(`synthetic raw file for ${s.code}\n`, 'utf8');
    fs.writeFileSync(full, body);
    entries.push({ path: rel, bytes: body.length, sha256: crypto.createHash('sha256').update(body).digest('hex') });
  }
  fs.mkdirSync(path.join(dir, 'reports'), { recursive: true });
  const audit = data.research_ulbs_to_check === null ? { tasks: {} } : { tasks: { '8_wards': { ulbs_to_check: data.research_ulbs_to_check } } };
  fs.writeFileSync(path.join(dir, 'reports', 'm2_final_audit.json'), JSON.stringify(audit), 'utf8');
  fs.writeFileSync(path.join(dir, 'reports', 'raw_manifest.json'), JSON.stringify({ built_utc: 'test', raw_files: entries }), 'utf8');
  return dir;
}

function tmpDir(label) {
  return fs.mkdtempSync(path.join(require('os').tmpdir(), `geo-import-${label}-`));
}

module.exports = { build, baseData, tmpDir, TE };
