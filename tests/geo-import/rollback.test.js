'use strict';

/**
 * Commit and rollback safety, against the in-memory store only (no MySQL).
 */

const fs = require('fs');
const { build, tmpDir } = require('./fixture');
const { prepare, batchRow } = require('../../src/geo-import/pipeline');
const { MemoryStore } = require('../../src/geo-import/store-memory');
const { commitBatch, rollbackBatch, GEO_TABLES } = require('../../src/geo-import/commit');

const dirs = [];
afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const BATCH = '11111111-2222-4333-8444-555555555555';

async function setup(mutate) {
  const dir = tmpDir('rollback');
  dirs.push(dir);
  const prepared = prepare({ root: build(dir, mutate) });
  const store = new MemoryStore();
  const row = batchRow(BATCH, prepared.files, prepared.report, 'test');
  await store.insertOne('geo_import_batches', { ...row, finished_at: row.started_at }); // a dry-run that finished
  return { ...prepared, store };
}

const geoRowCount = async (store) => {
  let n = 0;
  for (const t of GEO_TABLES) n += await store.count(t);
  return n;
};
const batchMode = async (store) => (await store.findOne('geo_import_batches', { public_id: BATCH })).mode;

describe('commit', () => {
  test('commits the whole plan in one transaction and marks the batch COMMITTED', async () => {
    const s = await setup();
    const res = await commitBatch({ store: s.store, plan: s.plan, report: s.report, batchPublicId: BATCH, files: s.files });
    expect(res.written.revenue_villages).toBe(5);
    expect(await batchMode(s.store)).toBe('COMMITTED');
    expect(s.store.inTransaction).toBe(false);
  });

  test('a failure half-way rolls back every row and marks the batch FAILED', async () => {
    const s = await setup();
    s.store.failOn = { table: 'gram_panchayat_villages', afterRows: 1 };
    await expect(commitBatch({ store: s.store, plan: s.plan, report: s.report, batchPublicId: BATCH, files: s.files })).rejects.toThrow(/injected failure/);
    expect(await geoRowCount(s.store)).toBe(0);
    expect(await batchMode(s.store)).toBe('FAILED');
    expect(s.store.inTransaction).toBe(false);
  });

  test('a failed critical check inside the transaction rolls back everything', async () => {
    const s = await setup();
    // Plan says 2 DERIVED ZP links; corrupt the report's expectation so the in-transaction check disagrees.
    s.report.summary.trust['zilla_parishads.district_link_status'] = { DERIVED: 99 };
    await expect(commitBatch({ store: s.store, plan: s.plan, report: s.report, batchPublicId: BATCH, files: s.files })).rejects.toThrow(/critical checks failed/);
    expect(await geoRowCount(s.store)).toBe(0);
    expect(await batchMode(s.store)).toBe('FAILED');
  });

  test('a database constraint violation (duplicate unique key) rolls back everything', async () => {
    const s = await setup();
    s.plan.tables.ulb_wards[1].values.lgd_code = s.plan.tables.ulb_wards[0].values.lgd_code; // bypasses validation on purpose
    await expect(commitBatch({ store: s.store, plan: s.plan, report: s.report, batchPublicId: BATCH, files: s.files })).rejects.toThrow(/duplicate/);
    expect(await geoRowCount(s.store)).toBe(0);
  });

  test.each([
    ['the batch does not exist', async (s) => ({ batchPublicId: '99999999-2222-4333-8444-555555555555' }), /does not exist/],
    ['the input files changed since the dry-run', async (s) => ({ files: s.files.map((f, i) => (i === 0 ? { ...f, sha256: '0'.repeat(64) } : f)) }), /input files differ/],
    ['validation now fails', async (s) => ({ report: { ...s.report, ok: false, errors: [{}] } }), /validation now reports 1 error/],
    ['the batch is not DRY_RUN', async (s) => { await s.store.update('geo_import_batches', 1, { mode: 'COMMITTED' }); return {}; }, /not DRY_RUN/],
    ['the dry-run never finished (R2)', async (s) => { await s.store.update('geo_import_batches', 1, { finished_at: null }); return {}; }, /did not finish its dry-run/],
    ['a geography table already has rows', async (s) => { await s.store.insertMany('geo_sources', [{ ...s.plan.tables.geo_sources[0].values, created_batch_id: 1 }]); return {}; }, /geo_sources is not empty/],
  ])('refuses when %s, and writes nothing', async (_name, change, re) => {
    const s = await setup();
    const args = { store: s.store, plan: s.plan, report: s.report, batchPublicId: BATCH, files: s.files, ...(await change(s)) };
    const before = await geoRowCount(s.store);
    await expect(commitBatch(args)).rejects.toThrow(re);
    expect(await geoRowCount(s.store)).toBe(before);
  });

  test('a dry-run batch that did not validate cleanly cannot be committed', async () => {
    const s = await setup((d) => { d.villages[0].census_2001_code = '4.0102E7'; });
    await expect(commitBatch({ store: s.store, plan: s.plan, report: s.report, batchPublicId: BATCH, files: s.files })).rejects.toThrow(/did not validate cleanly/);
    expect(await geoRowCount(s.store)).toBe(0);
  });
});

describe('rollback (geo:rollback)', () => {
  async function committed() {
    const s = await setup();
    await commitBatch({ store: s.store, plan: s.plan, report: s.report, batchPublicId: BATCH, files: s.files });
    return s;
  }

  test('deletes every row of the batch in reverse order and marks it ROLLED_BACK', async () => {
    const s = await committed();
    expect(await geoRowCount(s.store)).toBeGreaterThan(0);
    const res = await rollbackBatch({ store: s.store, batchPublicId: BATCH });
    expect(await geoRowCount(s.store)).toBe(0);
    expect(await batchMode(s.store)).toBe('ROLLED_BACK');
    expect(Object.keys(res.deleted)).toEqual([...GEO_TABLES].reverse());
  });

  test('refuses if a row outside the batch references the batch (FK)', async () => {
    const s = await committed();
    const other = await s.store.insertOne('geo_import_batches', batchRow('22222222-2222-4333-8444-555555555555', s.files, s.report, 'test'));
    const village = (await s.store.rows('revenue_villages'))[0];
    const gp = (await s.store.rows('gram_panchayats'))[1];
    await s.store.insertMany('gram_panchayat_villages', [{ gram_panchayat_id: gp.id, revenue_village_id: village.id, verification_status: 'DERIVED', basis: 'test', link_status: 'CURRENT', valid_from: null, valid_to: null, valid_basis: null, first_seen_on: '2026-12-21', last_seen_on: '2026-12-21', source_id: 1, created_batch_id: other, updated_batch_id: null }]);
    const before = await geoRowCount(s.store);
    await expect(rollbackBatch({ store: s.store, batchPublicId: BATCH })).rejects.toThrow(/referenced by 1 row\(s\) of gram_panchayat_villages/);
    expect(await geoRowCount(s.store)).toBe(before);
    expect(await batchMode(s.store)).toBe('COMMITTED');
  });

  test('refuses if a later batch added an alias to one of its rows (polymorphic reference)', async () => {
    const s = await committed();
    const other = await s.store.insertOne('geo_import_batches', batchRow('33333333-2222-4333-8444-555555555555', s.files, s.report, 'test'));
    const mandal = (await s.store.rows('mandals'))[0];
    await s.store.insertMany('geo_name_aliases', [{ entity_type: 'mandals', entity_id: mandal.id, alias: 'Later', alias_search_key: 'LATER', language: 'en', alias_kind: 'ALTERNATE_NAME', verification_status: 'UNVERIFIED', basis: 'test', source_id: 1, created_batch_id: other, updated_batch_id: null }]);
    await expect(rollbackBatch({ store: s.store, batchPublicId: BATCH })).rejects.toThrow(/geo_name_aliases.entity_id outside this batch/);
  });

  test('refuses if a row was changed by a later batch', async () => {
    const s = await committed();
    const other = await s.store.insertOne('geo_import_batches', batchRow('44444444-2222-4333-8444-555555555555', s.files, s.report, 'test'));
    const d = (await s.store.rows('districts'))[0];
    await s.store.update('districts', d.id, { updated_batch_id: other });
    await expect(rollbackBatch({ store: s.store, batchPublicId: BATCH })).rejects.toThrow(/changed by a later batch/);
  });

  test('refuses if a user already resolved one of its review items', async () => {
    const s = await committed();
    await s.store.insertMany('users', [{ id: 1 }]);
    const item = (await s.store.rows('geo_review_items'))[0];
    await s.store.update('geo_review_items', item.id, { review_status: 'RESOLVED', resolved_by_user_id: 1, resolved_at: '2026-12-22 10:00:00' });
    await expect(rollbackBatch({ store: s.store, batchPublicId: BATCH })).rejects.toThrow(/already resolved by a user/);
  });

  test('refuses a batch that is not COMMITTED', async () => {
    const s = await setup();
    await expect(rollbackBatch({ store: s.store, batchPublicId: BATCH })).rejects.toThrow(/not COMMITTED/);
  });

  test('a failure during the deletes restores every row (transaction)', async () => {
    const s = await committed();
    const before = await geoRowCount(s.store);
    const original = s.store.deleteWhere.bind(s.store);
    s.store.deleteWhere = async (table, filter) => { if (table === 'mandals') throw new Error('injected delete failure'); return original(table, filter); };
    await expect(rollbackBatch({ store: s.store, batchPublicId: BATCH })).rejects.toThrow(/injected delete failure/);
    expect(await geoRowCount(s.store)).toBe(before);
    expect(await batchMode(s.store)).toBe('COMMITTED');
  });
});

describe('memory store enforces what MySQL enforces', () => {
  test('ON DELETE RESTRICT', async () => {
    const s = await setup();
    await commitBatch({ store: s.store, plan: s.plan, report: s.report, batchPublicId: BATCH, files: s.files });
    await expect(s.store.deleteWhere('districts', {})).rejects.toThrow(/RESTRICT/);
  });
  test('the review-item resolution CHECKs (decision C)', async () => {
    const s = await setup();
    await commitBatch({ store: s.store, plan: s.plan, report: s.report, batchPublicId: BATCH, files: s.files });
    const item = (await s.store.rows('geo_review_items'))[0];
    await expect(s.store.update('geo_review_items', item.id, { review_status: 'RESOLVED' })).rejects.toThrow(/CHECK resolved_at/);
  });
  test('one CURRENT mapping row per (pair, trust level)', async () => {
    const s = await setup();
    await commitBatch({ store: s.store, plan: s.plan, report: s.report, batchPublicId: BATCH, files: s.files });
    const m = (await s.store.rows('constituency_village_mappings'))[0];
    const { id, is_current: _c, ...copy } = m;
    await expect(s.store.insertMany('constituency_village_mappings', [copy])).rejects.toThrow(/duplicate/);
    await expect(s.store.insertMany('constituency_village_mappings', [{ ...copy, link_status: 'ENDED' }])).resolves.toBe(1);
  });
});

describe('the batch row and the original error (R3, R4)', () => {
  const commitArgs = (s) => ({ store: s.store, plan: s.plan, report: s.report, batchPublicId: BATCH, files: s.files, backupFile: 'D:/backups/x.sql' });
  const batch = (s) => s.store.findOne('geo_import_batches', { public_id: BATCH });

  test('R3: a refused commit leaves the whole batch row unchanged, backup path included', async () => {
    const s = await setup();
    await s.store.update('geo_import_batches', 1, { finished_at: null });
    const before = { ...(await batch(s)) };
    await expect(commitBatch(commitArgs(s))).rejects.toThrow(/did not finish/);
    expect(await batch(s)).toEqual(before);
    expect(before.backup_file).toBeNull();
  });

  test('R3: the backup path is recorded with the outcome, COMMITTED or FAILED', async () => {
    const good = await setup();
    await commitBatch(commitArgs(good));
    expect(await batch(good)).toMatchObject({ mode: 'COMMITTED', backup_file: 'D:/backups/x.sql' });
    const bad = await setup();
    bad.store.failOn = { table: 'districts', afterRows: 0 };
    await expect(commitBatch(commitArgs(bad))).rejects.toThrow(/injected failure/);
    expect(await batch(bad)).toMatchObject({ mode: 'FAILED', backup_file: 'D:/backups/x.sql' });
  });

  test('R4: when marking the batch FAILED also fails, the original error is thrown and the second one is attached', async () => {
    const s = await setup();
    s.store.failOn = { table: 'districts', afterRows: 0 };
    s.store.update = async () => { throw new Error('connection lost'); };
    const err = await commitBatch(commitArgs(s)).catch((e) => e);
    expect(err.message).toMatch(/injected failure/);
    expect(err.cleanupErrors).toEqual(['marking the batch FAILED failed: connection lost']);
    expect(await geoRowCount(s.store)).toBe(0);
  });

  test('R4: when ROLLBACK itself fails, the batch is not marked and the original error is thrown', async () => {
    const s = await setup();
    s.store.failOn = { table: 'districts', afterRows: 0 };
    s.store.rollback = async () => { throw new Error('connection lost'); };
    const update = jest.spyOn(s.store, 'update');
    const err = await commitBatch(commitArgs(s)).catch((e) => e);
    expect(err.message).toMatch(/injected failure/);
    expect(err.cleanupErrors).toEqual(['ROLLBACK failed: connection lost']);
    expect(update).not.toHaveBeenCalled();
  });

  test('R4: a failing batch rollback also keeps its original error', async () => {
    const s = await setup();
    await commitBatch(commitArgs(s));
    s.store.deleteWhere = async () => { throw new Error('delete failed'); };
    s.store.rollback = async () => { throw new Error('connection lost'); };
    const err = await rollbackBatch({ store: s.store, batchPublicId: BATCH }).catch((e) => e);
    expect(err.message).toBe('delete failed');
    expect(err.cleanupErrors).toEqual(['ROLLBACK failed: connection lost']);
  });
});
