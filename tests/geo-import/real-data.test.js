'use strict';

/**
 * Checks against the real 21-12-2026 snapshot in database/master-data (outside
 * this repository). Read-only. Skipped where the data folder is absent.
 *
 *  - the reviewed lookup table in reviewed-tables.js equals the approved script's
 *  - current cleaned files: the ONLY errors are the 88 malformed Census-2001
 *    identifiers of U8 (39 village rows + 49 village-GP mapping rows)
 *  - with the U8 output folder as overlay: 0 errors, every §12 expectation met
 *  - the U8 output differs from the cleaned files in exactly 127 cells, all
 *    Census-2001 cells, all plain digits after the fix
 */

const fs = require('fs');
const path = require('path');
const { prepare } = require('../../src/geo-import/pipeline');
const { parseCsv } = require('../../src/geo-import/csv');
const { EXPECTED } = require('../../src/geo-import/constants');
const { VILLAGE_MANDAL_ALIAS } = require('../../src/geo-import/reviewed-tables');

const ROOT = path.join('D:', 'BRS', 'database', 'master-data', 'm2-geography');
const U8 = path.join(ROOT, 'proposed', 'u8_2026-12-22');
const present = fs.existsSync(path.join(ROOT, 'reports', 'raw_manifest.json')) && fs.existsSync(U8);
const maybe = present ? describe : describe.skip;

maybe('real data (read-only)', () => {
  test('reviewed-tables.js is a verbatim copy of VILLAGE_MANDAL_ALIAS in reconcile_villages.py', () => {
    const py = fs.readFileSync(path.join(ROOT, 'scripts', 'reconcile_villages.py'), 'utf8');
    const block = /VILLAGE_MANDAL_ALIAS = \{([\s\S]*?)\n\}/.exec(py)[1];
    const pairs = {};
    for (const m of block.matchAll(/\("([^"]+)", "([^"]+)"\): "([^"]+)"/g)) pairs[`${m[1]}|${m[2]}`] = m[3];
    expect(pairs).toEqual(VILLAGE_MANDAL_ALIAS);
  });

  test('current cleaned files: only the 88 U8 Census-2001 identifiers fail', () => {
    const res = prepare({ root: ROOT, expected: EXPECTED });
    expect(res.manifest).toMatchObject({ entries: 110, matched: 110, mismatched: [], missing: [], unlisted: [] });
    const census = res.report.errors.filter((e) => /Census-2001 code "[0-9.]+E[0-9]+" is not digits only/.test(e.message));
    expect(census).toHaveLength(88);
    const other = res.report.errors.filter((e) => !census.includes(e));
    // The 39 villages that fail are missing from the AC/GP rollups only through the expectation checks, not through new defects.
    expect(other.every((e) => e.code === 'EXPECTATION')).toBe(true);
    expect(res.report.ok).toBe(false);
  });

  test('F1: the 8 ward-numbering ULBs are flagged OPEN, by the list that names them', () => {
    const res = prepare({ root: ROOT, overlay: U8, expected: EXPECTED });
    const items = (res.plan.tables.geo_review_items || []).filter((r) => /^WARD_(NUMBERING|NUMBERS_MISSING|RESEARCH_DISCREPANCY)$/.test(r.values.item_type));
    const got = Object.fromEntries(items.map((r) => [r.values.source_row.ulb_name_en, r.values.item_type]));
    expect(got).toEqual({
      Nereducharla: 'WARD_NUMBERING', Thirumalagiri: 'WARD_NUMBERING', Medak: 'WARD_NUMBERING', Mahabubabad: 'WARD_NUMBERING', Warangal: 'WARD_NUMBERING',
      Bhainsa: 'WARD_NUMBERS_MISSING', Palwancha: 'WARD_NUMBERS_MISSING',
      Bhupalpalle: 'WARD_RESEARCH_DISCREPANCY',
    });
    expect(items.every((r) => r.values.severity === 'OPEN' && r.values.review_status === 'OPEN')).toBe(true);
    const byName = Object.fromEntries(items.map((r) => [r.values.source_row.ulb_name_en, r.values.source_row]));
    expect(byName.Bhainsa.issues).toEqual([{ issue: 'missing ward numbers', numbers: ['13', '14', '15'], source: 'reports/m2_final_audit.json tasks.8_wards.ulbs_to_check' }]);
    expect(byName.Palwancha.issues).toEqual([{ issue: 'missing ward numbers', numbers: ['33'], source: 'reports/m2_final_audit.json tasks.8_wards.ulbs_to_check' }]);
    expect(byName.Bhupalpalle.source_reference.research_list).toBeNull();
    expect(byName.Bhupalpalle.source_reference.ward_issue_file.lines).toHaveLength(6);
    expect(res.report.warnings.filter((w) => w.code === 'RESEARCH_DISCREPANCY')).toHaveLength(1);
  });

  test('with the U8 overlay: 0 errors and every §12 expectation met', () => {
    const res = prepare({ root: ROOT, overlay: U8, expected: EXPECTED });
    expect(res.report.errors).toEqual([]);
    expect(res.report.checks.filter((c) => !c.ok && c.level === 'ERROR')).toEqual([]);
    expect(res.files.filter((f) => f.fromOverlay).map((f) => f.file).sort()).toEqual([
      'cleaned/lgd_pri_local_bodies.csv', 'cleaned/lgd_ulb_wards.csv', 'cleaned/lgd_ulbs.csv', 'cleaned/lgd_village_gp_map.csv',
      'cleaned/villages_reconciled.csv', 'logs/lgd_xlsx_parse_log.json',
      'reports/review/villages_district_code_conflicts.csv', 'reports/review/villages_lgd_same_name_in_subdistrict.csv',
      'reports/review/villages_lgd_without_polygon_review.csv', 'reports/review/villages_name_differences.csv',
      'reports/review/villages_subdistrict_conflicts.csv', 'reports/review/villages_tgrac_uncoded_review.csv',
    ]);
    expect(res.report.summary.acMandal).toMatchObject({ nameRows: 690, codePairs: 689, tags: 10959 });
  });

  test('U8 output vs cleaned files: exactly 127 differing cells, all Census-2001, all plain digits', () => {
    const files = { 'lgd_villages.csv': 'cleaned', 'lgd_village_gp_map.csv': 'cleaned', 'villages_reconciled.csv': 'cleaned', 'lgd_pri_local_bodies.csv': 'cleaned', 'lgd_ulbs.csv': 'cleaned', 'lgd_ulb_wards.csv': 'cleaned' };
    const diffs = [];
    for (const [name, sub] of Object.entries(files)) {
      const before = parseCsv(fs.readFileSync(path.join(ROOT, sub, name), 'utf8'), name);
      const after = parseCsv(fs.readFileSync(path.join(U8, name), 'utf8'), name);
      expect(after.header).toEqual(before.header);
      expect(after.rows.length).toBe(before.rows.length);
      before.rows.forEach((r, i) => {
        for (const h of before.header) {
          if (r.record[h] !== after.rows[i].record[h]) diffs.push({ name, row: i + 1, column: h, before: r.record[h], after: after.rows[i].record[h] });
        }
      });
    }
    expect(diffs).toHaveLength(127);
    expect(new Set(diffs.map((d) => d.column))).toEqual(new Set(['census_2001_code', 'village_census_2001_code']));
    expect(diffs.every((d) => /E/.test(d.before) && /^[0-9]+$/.test(d.after))).toBe(true);
    const recorded = JSON.parse(fs.readFileSync(path.join(U8, 'u8_cell_diff.json'), 'utf8'));
    expect(recorded).toHaveLength(127);
  });
});
