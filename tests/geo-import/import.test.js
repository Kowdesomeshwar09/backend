'use strict';

/**
 * Staging, validation and trust tests on the synthetic fixture. No database:
 * everything runs in memory.
 */

const fs = require('fs');
const { build, tmpDir } = require('./fixture');
const { prepare, dryRunOffline } = require('../../src/geo-import/pipeline');
const { validatePlan } = require('../../src/geo-import/validate');

const dirs = [];
function fixture(mutate) {
  const dir = tmpDir('import');
  dirs.push(dir);
  return build(dir, mutate);
}
afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const rowsOf = (res, table) => res.plan.tables[table] || [];
const find = (res, table, key) => rowsOf(res, table).find((r) => r.key === key);
const errorsMatching = (res, re) => res.report.errors.filter((e) => re.test(e.message));

describe('clean fixture', () => {
  let res;
  beforeAll(async () => { res = await dryRunOffline({ root: fixture() }); });

  test('validates with 0 errors, simulates the commit and verifies field by field', () => {
    expect(res.report.errors).toEqual([]);
    expect(res.manifest.ok).toBe(true);
    expect(res.simulation.ok).toBe(true);
    expect(res.verification.ok).toBe(true);
    expect(res.verification.differences).toEqual([]);
  });

  test('codes stay exact strings; NULL, never empty string', () => {
    const v1 = find(res, 'revenue_villages', '990001').values;
    expect(v1.census_2001_code).toBe('40102000');
    expect(find(res, 'revenue_villages', '990002').values.census_2001_code).toBeNull();
    expect(find(res, 'mandals', '9101').values.census_2011_code).toBe('04305');
    expect(find(res, 'districts', '902').values.census_2011_code).toBeNull();
    expect(find(res, 'ulb_wards', '880002').values.ward_number).toBe('1');
    for (const rows of Object.values(res.plan.tables)) for (const r of rows) for (const v of Object.values(r.values)) expect(v).not.toBe('');
  });

  test('AC-mandal links are built by mandal code: 3 name rows -> 3 pairs, the lower-case "alfa" folds into code 9101', () => {
    expect(res.report.summary.acMandal).toMatchObject({ nameRows: 3, codePairs: 3, tags: 4, caseOnlyNameMatches: 1 });
    expect(rowsOf(res, 'constituency_mandal_mappings').map((r) => r.key).sort()).toEqual(['1|9101|DERIVED', '2|9101|DERIVED', '2|9102|DERIVED']);
  });

  test('official names come from LGD; TGRAC spellings become aliases only', () => {
    expect(find(res, 'districts', '901').values.name_en).toBe('Testpur');
    expect(find(res, 'mandals', '9101').values.name_en).toBe('Alpha');
    const aliases = rowsOf(res, 'geo_name_aliases').map((a) => `${a.values.entity_type}:${a.values.alias}:${a.values.verification_status}`).sort();
    expect(aliases).toEqual([
      'assembly_constituencies:Betapuram:VERIFIED',
      'districts:Testpoor:DERIVED',
      'mandals:Alfa:DERIVED',
      'revenue_villages:Vilage 990001:DERIVED',
      'urban_local_bodies:GHMC:UNVERIFIED',
      'urban_local_bodies:Test Pet Town:DERIVED',
    ]);
  });
});

describe('malformed identifiers', () => {
  test('a Census-2001 code in scientific notation (U8) is an error and is not converted', () => {
    const res = prepare({ root: fixture((d) => { d.villages[0].census_2001_code = '4.0102E7'; }) });
    expect(res.report.ok).toBe(false);
    expect(errorsMatching(res, /Census-2001 code "4\.0102E7" is not digits only/)).toHaveLength(1);
    expect(find(res, 'revenue_villages', '990001').values.census_2001_code).toBeNull();
  });

  test('the same defect in the village-GP mapping file is caught even though the column is not loaded', () => {
    const res = prepare({ root: fixture((d) => { d.village_gp_map[0].village_census_2001_code = '4.0102E7'; }) });
    expect(errorsMatching(res, /4\.0102E7/)).toHaveLength(1);
  });

  test.each([
    ['LGD code with ".0"', (d) => { d.villages[1].village_lgd_code = '990002.0'; }, /not a plain positive integer/],
    ['negative ward number', (d) => { d.wards[0].ward_number = '-1'; }, /ward number "-1"/],
    ['Census-2011 code of the wrong width', (d) => { d.villages[0].census_2011_code = '99001'; }, /not 6 digits/],
    ['unknown village category', (d) => { d.villages[0].village_category = 'Rurban'; }, /village_category: unknown source value/],
    ['unknown ULB type name (U9: type codes are never mapped)', (d) => { d.ulbs[1].lb_type_name = 'Nagar Panchayat'; }, /ulb_type: unknown source value/],
  ])('%s', (_name, mutate, re) => {
    const res = prepare({ root: fixture(mutate) });
    expect(res.report.ok).toBe(false);
    expect(errorsMatching(res, re).length).toBeGreaterThan(0);
  });
});

describe('duplicates', () => {
  test('a repeated village LGD code', () => {
    const res = prepare({ root: fixture((d) => { d.villages[1].village_lgd_code = '990001'; }) });
    expect(res.report.errors.some((e) => e.code === 'DUPLICATE' && e.table === 'revenue_villages')).toBe(true);
  });
  test('a repeated GP-village pair', () => {
    const res = prepare({ root: fixture((d) => { d.village_gp_map.push({ ...d.village_gp_map[0] }); }) });
    expect(res.report.errors.some((e) => e.code === 'DUPLICATE' && e.table === 'gram_panchayat_villages')).toBe(true);
  });
  test('a repeated Census-2011 code on two villages (unique key)', () => {
    const res = prepare({ root: fixture((d) => { d.villages[1].census_2011_code = '990001'; }) });
    expect(errorsMatching(res, /unique key \(census_2011_code\)/)).toHaveLength(1);
  });
  test('two "matched" TGRAC points for one GP: no coordinate is chosen', () => {
    const res = prepare({ root: fixture((d) => { d.gp_point_status[1] = { tgrac_objectid: '502', lgd_gp_code: '7201', status: 'matched: village code chain + identical name' }; }) });
    expect(errorsMatching(res, /GP 7201 has 2 candidate points/)).toHaveLength(1);
    expect(find(res, 'gram_panchayats', '7201').values.hq_latitude).toBeNull();
  });
});

describe('missing mappings', () => {
  test.each([
    ['village in an unknown mandal', (d) => { d.villages[0].subdistrict_lgd_code = '9999'; }, /mandal_id -> mandals 9999 does not exist/],
    ['GP with an unknown parent MP', (d) => { d.pri[2].parent_lb_lgd_code = '7999'; }, /mandal_parishad_id -> mandal_parishads 7999 does not exist/],
    ['AC with an unmapped CEO district', (d) => { d.acs[0].ceo_district_no = '9'; }, /CEO district 9 is not mapped/],
    ['AC-mandal row whose mandal name resolves to nothing', (d) => { d.map_ac_mandal[2].mandal_name = 'Gamma'; }, /resolves to 0 mandals/],
    ['LGD sub-district without a reconciled mandal', (d) => { d.lgd_subdistricts.push({ lgd_serial: 3, subdistrict_lgd_code: '9103', name_en: 'Gamma', district_name_lgd: 'Testpur', census_2011_code: '', census_2001_code_in_district: '' }); }, /9103 has no reconciled mandal/],
    ['GP-village link to an unknown village', (d) => { d.village_gp_map[0].village_lgd_code = '990099'; }, /revenue_villages 990099 does not exist/],
  ])('%s', (_name, mutate, re) => {
    const res = prepare({ root: fixture(mutate) });
    expect(res.report.ok).toBe(false);
    expect(errorsMatching(res, re).length).toBeGreaterThan(0);
  });

  test('no mapping is invented: the unresolved AC-mandal row produces no link', () => {
    const res = prepare({ root: fixture((d) => { d.map_ac_mandal[2].mandal_name = 'Gamma'; }) });
    expect(rowsOf(res, 'constituency_mandal_mappings').map((r) => r.key)).not.toContain('2|9102|DERIVED');
  });
});

describe('invalid coordinates (V7)', () => {
  test('a matched point outside the bounding box gives no coordinate and an OPEN review item', () => {
    const res = prepare({ root: fixture((d) => { d.gp_points[0].latitude = '25.1'; }) });
    expect(res.report.ok).toBe(true);
    expect(find(res, 'gram_panchayats', '7201').values).toMatchObject({ hq_latitude: null, hq_longitude: null, hq_location_status: null, hq_tgrac_objectid: null });
    const item = rowsOf(res, 'geo_review_items').find((r) => r.values.item_type === 'GP_POINT_OUT_OF_BOUNDS');
    expect(item.values.severity).toBe('OPEN');
    expect(item.refs.entity_id).toEqual({ table: 'gram_panchayats', key: '7201' });
  });
  test('a non-numeric point gives no coordinate and GP_POINT_NOT_NUMERIC', () => {
    const res = prepare({ root: fixture((d) => { d.gp_points[0].longitude = '80,08'; }) });
    expect(find(res, 'gram_panchayats', '7201').values.hq_longitude).toBeNull();
    expect(rowsOf(res, 'geo_review_items').filter((r) => r.values.item_type === 'GP_POINT_NOT_NUMERIC')).toHaveLength(1);
  });
  test('a valid point is stored as its exact text and DERIVED, never VERIFIED', () => {
    const res = prepare({ root: fixture() });
    expect(find(res, 'gram_panchayats', '7201').values).toMatchObject({
      hq_latitude: '18.4648757571776', hq_longitude: '80.0886472337073', hq_location_source: 'TGRAC', hq_location_status: 'DERIVED', hq_tgrac_objectid: '501',
    });
  });
});

describe('trust classification: nothing uncertain becomes VERIFIED', () => {
  let res;
  beforeAll(() => { res = prepare({ root: fixture() }); });

  test('each relationship carries the approved trust level (§3)', () => {
    const statuses = (table, col = 'verification_status') => [...new Set(rowsOf(res, table).map((r) => r.values[col]))];
    expect(statuses('constituency_district_mappings')).toEqual(['DERIVED']);
    expect(statuses('constituency_mandal_mappings')).toEqual(['DERIVED']);
    expect(statuses('constituency_village_mappings')).toEqual(['DERIVED']);
    expect(statuses('zilla_parishads', 'district_link_status')).toEqual(['DERIVED']);
    expect(statuses('revenue_divisions')).toEqual(['UNVERIFIED']);
    expect(statuses('mandals', 'revenue_division_link_status')).toEqual(['UNVERIFIED']);
    expect(statuses('gram_panchayat_villages')).toEqual(['VERIFIED']);
    expect(find(res, 'revenue_villages', '990003').values.verification_status).toBe('CONFLICT');
  });

  test('a candidate boundary stays CANDIDATE with no polygon link', () => {
    expect(find(res, 'revenue_villages', '990004').values).toMatchObject({ boundary_status: 'CANDIDATE', tgrac_objectid: null });
    expect(find(res, 'revenue_villages', '990005').values).toMatchObject({ boundary_status: 'NONE', tgrac_objectid: null });
  });

  test('every VERIFIED value comes from an OFFICIAL (LGD/CEO) origin', () => {
    for (const rows of Object.values(res.plan.tables)) {
      for (const r of rows) {
        for (const col of ['verification_status', 'revenue_division_link_status', 'district_link_status', 'hq_location_status']) {
          if (r.values[col] === 'VERIFIED') expect([r.table, col, r.trust[col]]).toEqual([r.table, col, 'OFFICIAL']);
        }
      }
    }
  });

  test.each([
    ['an AC-mandal mapping', 'constituency_mandal_mappings', 'verification_status'],
    ['a revenue division', 'revenue_divisions', 'verification_status'],
    ['the GHMC alias', 'geo_name_aliases', 'verification_status'],
    ['a ZP district link', 'zilla_parishads', 'district_link_status'],
    ['a GP coordinate', 'gram_panchayats', 'hq_location_status'],
  ])('the trust guard rejects %s promoted to VERIFIED', (_name, table, col) => {
    const plan = prepare({ root: fixture() }).plan;
    const row = plan.tables[table].find((r) => r.values[col] && r.values[col] !== 'VERIFIED');
    row.values[col] = 'VERIFIED';
    const report = validatePlan(plan);
    expect(report.ok).toBe(false);
    expect(report.errors.some((e) => e.code === 'TRUST' && e.table === table)).toBe(true);
  });

  test('a trust value without a declared origin is rejected', () => {
    const plan = prepare({ root: fixture() }).plan;
    delete plan.tables.states[0].trust.verification_status;
    expect(validatePlan(plan).errors.some((e) => e.code === 'TRUST' && /no declared origin/.test(e.message))).toBe(true);
  });

  test('review items are always written OPEN; none is auto-resolved', () => {
    const items = rowsOf(res, 'geo_review_items');
    expect(items.length).toBeGreaterThan(0);
    expect(new Set(items.map((r) => r.values.review_status))).toEqual(new Set(['OPEN']));
    expect(items.every((r) => r.values.resolved_at === null && r.values.resolved_by_user_id === null)).toBe(true);
  });
});

describe('pre-flight', () => {
  test('a changed raw file stops validation', () => {
    const root = fixture();
    fs.appendFileSync(`${root}/raw/ceo-telangana/aclist.pdf`, 'x');
    const res = prepare({ root });
    expect(res.manifest.mismatched).toEqual(['raw/ceo-telangana/aclist.pdf']);
    expect(res.report.errors.some((e) => e.code === 'PREFLIGHT')).toBe(true);
  });
  test('an unlisted raw file stops validation', () => {
    const root = fixture();
    fs.writeFileSync(`${root}/raw/ceo-telangana/extra.pdf`, 'x');
    expect(prepare({ root }).manifest.unlisted).toEqual(['raw/ceo-telangana/extra.pdf']);
  });
  test('the input files are never modified by a dry-run', async () => {
    const root = fixture();
    const before = fs.readFileSync(`${root}/cleaned/villages_reconciled.csv`);
    await dryRunOffline({ root });
    expect(fs.readFileSync(`${root}/cleaned/villages_reconciled.csv`).equals(before)).toBe(true);
  });
});

describe('preview content (plan §4)', () => {
  test('samples are reproducible, at most 20 per table, and no table outside the 23 M2 tables is planned', async () => {
    const { samples, outsideTables, SAMPLE_SIZE } = require('../../src/geo-import/preview');
    const { INSERT_ORDER } = require('../../src/geo-import/schema');
    const root = fixture();
    const a = prepare({ root });
    const b = prepare({ root });
    expect(JSON.stringify(samples(a.plan))).toBe(JSON.stringify(samples(b.plan)));
    for (const t of INSERT_ORDER) expect(samples(a.plan)[t].length).toBe(Math.min(SAMPLE_SIZE, (a.plan.tables[t] || []).length));
    expect(outsideTables(a.plan)).toEqual([]);
    a.plan.tables.users = [{ key: 'x' }];
    expect(outsideTables(a.plan)).toEqual(['users']);
  });

  test('the written preview has the unchanged-areas and sample sections', async () => {
    const dir = tmpDir('preview');
    dirs.push(dir);
    const res = await dryRunOffline({ root: fixture(), reportDir: dir });
    const md = fs.readFileSync(res.written.md, 'utf8');
    expect(md).toMatch(/## 12\. Unchanged areas/);
    expect(md).toMatch(/No row is planned for `users`/);
    expect(md).toMatch(/## 13\. Samples/);
    const json = JSON.parse(fs.readFileSync(res.written.json, 'utf8'));
    expect(json.outsideTables).toEqual([]);
    expect(Object.keys(json.samples)).toHaveLength(23);
  });
});

describe('ward-numbering flags (decision F1)', () => {
  const WARD_TYPES = ['WARD_NUMBERING', 'WARD_NUMBERS_MISSING', 'WARD_RESEARCH_DISCREPANCY'];
  const wardItems = (res) => rowsOf(res, 'geo_review_items').filter((r) => WARD_TYPES.includes(r.values.item_type));
  const itemFor = (res, code) => wardItems(res).filter((r) => r.refs.entity_id.key === code);

  test('one OPEN item per ULB named by either list, typed by which list names it', () => {
    const res = prepare({ root: fixture() });
    expect(res.report.errors).toEqual([]);
    expect(wardItems(res).map((r) => [r.refs.entity_id.key, r.values.item_type]).sort()).toEqual([
      ['251664', 'WARD_NUMBERING'], // both lists
      ['960002', 'WARD_NUMBERS_MISSING'], // research list only (a gap)
      ['960003', 'WARD_RESEARCH_DISCREPANCY'], // ward issue file only
    ]);
    expect(res.plan.stats.wardFlags).toEqual({ ulbs: 3, researchList: 2, issueFileUlbs: 2, both: 1, researchOnly: 1, fileOnly: 1 });
  });

  test('every item carries ULB identity, issue type, source reference, explanation and OPEN status', () => {
    const res = prepare({ root: fixture() });
    for (const r of wardItems(res)) {
      const v = r.values;
      expect(r.refs.entity_id.table).toBe('urban_local_bodies');
      expect(v.entity_type).toBe('urban_local_bodies');
      expect(v.severity).toBe('OPEN');
      expect(v.review_status).toBe('OPEN');
      expect(v.resolved_by_user_id).toBeNull();
      expect(v.source_file).toMatch(/^reports\/(review\/wards_issues\.csv|m2_final_audit\.json)$/);
      expect(v.recommended_resolution).toMatch(/no ward number is added, changed or renumbered/);
      const sr = v.source_row;
      expect(sr.ulb_lgd_code).toBe(r.refs.entity_id.key);
      expect(sr.ulb_name_en).toEqual(expect.any(String));
      expect(sr.issue_type).toBe(v.item_type);
      expect(sr.issues.length).toBeGreaterThan(0);
      expect(sr.explanation.length).toBeGreaterThan(40);
      expect(sr.source_reference.lgd_ward_file).toBe('cleaned/lgd_ulb_wards.csv');
      expect(sr.source_reference.ward_issue_file || sr.source_reference.research_list).toBeTruthy();
    }
    const missing = itemFor(res, '960002')[0].values.source_row;
    expect(missing.issues).toEqual([{ issue: 'missing ward numbers', numbers: ['2'], source: 'reports/m2_final_audit.json tasks.8_wards.ulbs_to_check' }]);
    expect(missing.source_reference).toMatchObject({ ward_issue_file: null, research_list: { path: 'tasks.8_wards.ulbs_to_check.Gappur', missing: ['2'] } });
    const both = itemFor(res, '251664')[0].values.source_row;
    expect(both.issues.map((i) => i.issue)).toEqual(['duplicate ward number in ULB', 'repeated ward numbers']); // each source's own classification
  });

  test('the research/importer discrepancy is reported and left OPEN, never resolved', () => {
    const res = prepare({ root: fixture() });
    const item = itemFor(res, '960003')[0];
    expect(item.values.source_row.source_reference.research_list).toBeNull();
    expect(item.values.source_row.explanation).toMatch(/importer does not decide which is right/);
    expect(res.report.warnings.filter((w) => w.code === 'RESEARCH_DISCREPANCY')).toHaveLength(1);
  });

  test('no ward is added, changed or renumbered: ward rows are identical with or without the research list', () => {
    const withList = prepare({ root: fixture() });
    const without = prepare({ root: fixture((d) => { d.research_ulbs_to_check = {}; }) });
    const wards = (res) => rowsOf(res, 'ulb_wards').map((r) => [r.key, r.values]);
    expect(wards(withList)).toEqual(wards(without));
    expect(rowsOf(withList, 'ulb_wards').filter((r) => r.refs.urban_local_body_id.key === '960002').map((r) => r.values.ward_number)).toEqual(['1', '3']);
    expect(rowsOf(withList, 'ulb_wards')).toHaveLength(6);
  });

  test('a research claim the LGD ward file does not bear out is an ERROR', () => {
    const present = prepare({ root: fixture((d) => { d.research_ulbs_to_check.Gappur.missing = '3'; }) });
    expect(errorsMatching(present, /research says ward number 3 is missing in Gappur \(960002\), but the LGD ward file has it/)).toHaveLength(1);
    const single = prepare({ root: fixture((d) => { d.research_ulbs_to_check.Gappur.dups = '1'; }) });
    expect(errorsMatching(single, /research says ward number 1 is repeated in Gappur \(960002\), but the LGD ward file has it 1 time/)).toHaveLength(1);
  });

  test('a research ULB name that is not exactly one LGD ULB name is an ERROR (no fuzzy matching)', () => {
    const res = prepare({ root: fixture((d) => { d.research_ulbs_to_check = { Gapur: { dups: '', missing: '2' } }; }) });
    expect(errorsMatching(res, /research ward ULB "Gapur" matches 0 LGD ULB names exactly/)).toHaveLength(1);
    expect(itemFor(res, '960002')).toEqual([]);
  });

  test('a missing research list is an ERROR', () => {
    const res = prepare({ root: fixture((d) => { d.research_ulbs_to_check = null; }) });
    expect(errorsMatching(res, /has no tasks\.8_wards\.ulbs_to_check/)).toHaveLength(1);
  });

  test('the research audit is hashed with the other inputs, so a changed list blocks the commit', () => {
    const res = prepare({ root: fixture() });
    expect(res.files.find((f) => f.id === 'research_audit')).toMatchObject({ file: 'reports/m2_final_audit.json', sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });
});
