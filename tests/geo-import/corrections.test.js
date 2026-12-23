'use strict';

/**
 * Approved corrections (corrections.js): the rows are added exactly once, as
 * approved, under their own batch. No database: in-memory store, and a fake
 * connection for the MySQL path. The synthetic correction is invented test
 * data; the last block checks M2 correction 1 on the real files (read-only).
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { build, tmpDir } = require('./fixture');
const { prepare, batchRow, dryRunOffline } = require('../../src/geo-import/pipeline');
const { CORRECTIONS } = require('../../src/geo-import/corrections');
const { EXPECTED } = require('../../src/geo-import/constants');
const { MemoryStore } = require('../../src/geo-import/store-memory');
const { MysqlStore } = require('../../src/geo-import/store-mysql');
const { commitBatch, rollbackBatch, GEO_TABLES, batchColumn } = require('../../src/geo-import/commit');
const { verifyBatch } = require('../../src/geo-import/verify');
const { payloadOf } = require('../../src/geo-import/staging');

const dirs = [];
afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const IMPORT = '11111111-2222-4333-8444-555555555555';
const CORRECTION = '99999999-2222-4333-8444-555555555555';
const PDF = 'raw/ceo-telangana/pclist.pdf';
const PCS = 'cleaned/parliamentary_constituencies.csv';
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Fixture folder plus a synthetic correction of its PC 1. `edit` changes the correction before it is "approved" (hashed). */
function setup({ edit = null, data = null } = {}) {
  const root = tmpDir('correction');
  dirs.push(root);
  build(root, data);
  const pdfSha = sha(fs.readFileSync(path.join(root, PDF)));
  const json = {
    batch: {
      public_id: CORRECTION, label: 'Test correction', snapshot_date: '2026-12-21', mode: 'COMMITTED', run_by: 'test', tool_version: 'test 1',
      files: [{ file: PDF, sha256: pdfSha }, { file: PCS, sha256: sha(fs.readFileSync(path.join(root, PCS))) }], counts: { geo_name_aliases: 1, geo_review_items: 1 },
    },
    aliases: [{ pc_no: '1', alias: 'Testapoor', alias_search_key: 'TESTAPOOR', language: 'en', alias_kind: 'SPELLING_VARIANT', verification_status: 'UNVERIFIED', source_code: 'CEO_PCLIST', basis: 'test' }],
    review_items: [{ pc_no: '1', item_type: 'PC_NAME_DISCREPANCY', severity: 'OPEN', source_file: PDF, source_row: { source_code: 'CEO_PCLIST', source_sha256: pdfSha, alias: 'Testapoor', canonical_name_en: 'Testpur' }, recommended_resolution: 'Confirm' }],
  };
  if (edit) edit(json);
  const file = path.join(root, 'correction.json');
  fs.writeFileSync(file, JSON.stringify(json));
  return { root, json, spec: { id: 'test-correction', path: file, approvedSha256: sha(fs.readFileSync(file)) } };
}

const prepareWith = (s, corrections = [s.spec]) => prepare({ root: s.root, corrections });
const messages = (p) => p.report.errors.map((e) => e.message).join('\n');
const correctionRows = (p) => Object.values(p.plan.tables).flat().filter((r) => r.batchKey);

async function dryRun(p, store = new MemoryStore(), publicId = IMPORT) {
  const row = batchRow(publicId, p.files, p.report, 'test');
  await store.insertOne('geo_import_batches', { ...row, finished_at: row.started_at });
  return { ...p, store };
}
const commit = (s, publicId = IMPORT) => commitBatch({ store: s.store, plan: s.plan, report: s.report, batchPublicId: publicId, files: s.files, backupFile: 'D:/backups/x.sql' });
const verify = (s, publicId = IMPORT) => verifyBatch({ store: s.store, batchPublicId: publicId, plan: s.plan, report: s.report });
const total = async (store) => { let n = 0; for (const t of GEO_TABLES) n += await store.count(t); return n; };
const batch = (store, publicId) => store.findOne('geo_import_batches', { public_id: publicId });

describe('plan', () => {
  test('adds one batch, one alias and one review item; every other planned row is identical', () => {
    const s = setup();
    const p = prepareWith(s);
    const without = prepare({ root: s.root });
    expect(p.report.errors).toEqual([]);
    expect(p.report.summary.rows.geo_import_batches).toBe(2);
    expect(p.report.summary.corrections).toEqual({ [CORRECTION]: { geo_name_aliases: 1, geo_review_items: 1 } });
    expect(correctionRows(p).map((r) => [r.table, r.key])).toEqual([
      ['geo_name_aliases', 'parliamentary_constituencies|1|Testapoor|en'], ['geo_review_items', 'PC_NAME_DISCREPANCY|parliamentary_constituencies:1']]);
    const others = (x) => Object.entries(x.plan.tables).filter(([t]) => t !== 'geo_import_batches').flatMap(([, rows]) => rows).filter((r) => !r.batchKey).map((r) => JSON.stringify(payloadOf(r)));
    expect(others(p).sort()).toEqual(others(without).sort());
  });

  test('the correction file is hashed with the inputs, so a commit is refused if it changed since the dry-run', async () => {
    const s = setup();
    const p = await dryRun(prepareWith(s));
    expect(p.files.find((f) => f.id === 'test-correction').sha256).toBe(s.spec.approvedSha256);
    await expect(commit({ ...p, files: p.files.map((f) => (f.id === 'test-correction' ? { ...f, sha256: '0'.repeat(64) } : f)) })).rejects.toThrow(/input files differ/);
    expect(await total(p.store)).toBe(0);
  });

  test('a file that is not the approved one adds nothing and blocks the import', () => {
    const s = setup();
    fs.appendFileSync(s.spec.path, ' ');
    const p = prepareWith(s);
    expect(messages(p)).toMatch(/is not the approved/);
    expect(p.report.ok).toBe(false);
    expect(correctionRows(p)).toEqual([]);
  });

  test('a source file that changed since the approval blocks the import', () => {
    const s = setup();
    fs.appendFileSync(path.join(s.root, PCS), '\n');
    expect(messages(prepareWith(s))).toMatch(/source file cleaned\/parliamentary_constituencies.csv is not the approved version/);
  });

  test.each([
    ['a VERIFIED alias', (j) => { j.aliases[0].verification_status = 'VERIFIED'; }, /VERIFIED is not allowed for a INFERRED origin/],
    ['a constituency that does not exist', (j) => { j.aliases[0].pc_no = '7'; j.review_items[0].pc_no = '7'; }, /parliamentary_constituencies 7 does not exist/],
    ['another stored name', (j) => { j.review_items[0].source_row.canonical_name_en = 'Elsewhere'; }, /the stored name of PC 1 is "Testpur", not "Elsewhere"/],
    ['a search key that does not follow the rule', (j) => { j.aliases[0].alias_search_key = 'WRONG'; }, /alias_search_key would not be stored as approved/],
    ['an item that is not OPEN', (j) => { j.review_items[0].severity = 'INFO'; }, /severity INFO, not OPEN/],
    ['another source hash', (j) => { j.review_items[0].source_row.source_sha256 = '0'.repeat(64); }, /is not the file that PC 1 was checked against/],
    ['an unknown source', (j) => { j.aliases[0].source_code = 'NOPE'; }, /geo_sources NOPE does not exist/],
    ['an alias without a review item', (j) => { j.review_items = []; j.batch.counts.geo_review_items = 0; }, /has no review item/],
    ['a count that differs from the rows', (j) => { j.batch.counts.geo_name_aliases = 2; }, /counts of the batch differ/],
    ['a field the table does not have', (j) => { j.aliases[0].note = 'x'; }, /note would not be stored as approved/],
  ])('%s is an error', (_name, edit, re) => {
    const p = prepareWith(setup({ edit }));
    expect(p.report.ok).toBe(false);
    expect(messages(p)).toMatch(re);
  });
});

describe('duplicate prevention', () => {
  test('the same correction listed twice is an error', () => {
    const s = setup();
    const p = prepareWith(s, [s.spec, s.spec]);
    expect(messages(p)).toMatch(/duplicate geo_import_batches key 99999999/);
    expect(messages(p)).toMatch(/duplicate geo_name_aliases key/);
    expect(messages(p)).toMatch(/duplicate geo_review_items key/);
  });

  test('the same alias twice, also in another letter case (MySQL compares without case)', () => {
    const p = prepareWith(setup({ edit: (j) => { j.aliases.push({ ...j.aliases[0], alias: 'TESTAPOOR' }); j.batch.counts.geo_name_aliases = 2; } }));
    expect(messages(p)).toMatch(/"TESTAPOOR" of PC 1 duplicates a name or alias of PC 1/);
  });

  test('an alias that is already the name of a constituency', () => {
    const p = prepareWith(setup({ edit: (j) => { j.aliases[0].alias = 'TESTPUR'; j.aliases[0].alias_search_key = 'TESTPUR'; j.review_items[0].source_row.alias = 'TESTPUR'; } }));
    expect(messages(p)).toMatch(/"TESTPUR" of PC 1 duplicates a name or alias of PC 1/);
  });
});

describe('commit, verify, repeat, roll back (in memory)', () => {
  test('writes the rows under the correction\'s own batch, in the same commit, and verifies', async () => {
    const p = await dryRun(prepareWith(setup()));
    const res = await commit(p);
    const own = await batch(p.store, CORRECTION);
    expect(own).toMatchObject({ mode: 'COMMITTED', label: 'Test correction', run_by: 'test', tool_version: 'test 1', backup_file: 'D:/backups/x.sql', counts: { geo_name_aliases: 1, geo_review_items: 1 } });
    expect(own.finished_at).toBe(own.started_at);
    expect(res.corrections).toEqual({ [CORRECTION]: { id: own.id, written: { geo_name_aliases: 1, geo_review_items: 1 } } });
    expect((await batch(p.store, IMPORT)).counts.geo_name_aliases).toBe(p.plan.tables.geo_name_aliases.length - 1);
    const pc = (await p.store.rows('parliamentary_constituencies'))[0];
    expect(pc.name_en).toBe('Testpur');
    expect(await p.store.rows('geo_name_aliases', { created_batch_id: own.id })).toEqual([expect.objectContaining({ entity_type: 'parliamentary_constituencies', entity_id: pc.id, alias: 'Testapoor', verification_status: 'UNVERIFIED' })]);
    expect(await p.store.rows('geo_review_items', { batch_id: own.id })).toEqual([expect.objectContaining({ entity_id: pc.id, review_status: 'OPEN', resolved_at: null })]);
    const v = await verify(p);
    expect(v.differences).toEqual([]);
    expect(v.ok).toBe(true);
  });

  test('running the same commit again, or a new dry-run of it, is refused and changes nothing', async () => {
    const p = await dryRun(prepareWith(setup()));
    await commit(p);
    const before = JSON.stringify(p.store.data);
    await expect(commit(p)).rejects.toThrow(/is COMMITTED, not DRY_RUN/);
    expect(JSON.stringify(p.store.data)).toBe(before);
    const again = '22222222-2222-4333-8444-555555555555';
    await dryRun(p, p.store, again);
    await expect(commit(p, again)).rejects.toThrow(/not empty/);
    expect(await p.store.count('geo_name_aliases', { alias: 'Testapoor' })).toBe(1);
  });

  test('refused when the correction is already recorded, even if the tables are empty', async () => {
    const p = await dryRun(prepareWith(setup()));
    await p.store.insertOne('geo_import_batches', { ...batchRow(CORRECTION, p.files, p.report, 'test'), mode: 'COMMITTED' });
    await expect(commit(p)).rejects.toThrow(`correction ${CORRECTION} is already recorded (COMMITTED)`);
    expect(await total(p.store)).toBe(0);
    expect((await batch(p.store, IMPORT)).mode).toBe('DRY_RUN');
  });

  test.each(['geo_name_aliases', 'geo_review_items'])('a failure on the last row of %s leaves no row and no correction batch', async (table) => {
    const p = await dryRun(prepareWith(setup()));
    p.store.failOn = { table, afterRows: p.plan.tables[table].length - 1 };
    await expect(commit(p)).rejects.toThrow(/injected failure/);
    expect(await total(p.store)).toBe(0);
    expect(await batch(p.store, CORRECTION)).toBeNull();
    expect((await batch(p.store, IMPORT)).mode).toBe('FAILED');
  });

  test('a correction row written under the import\'s batch fails the checks inside the transaction', async () => {
    const p = await dryRun(prepareWith(setup()));
    const insertMany = p.store.insertMany.bind(p.store);
    p.store.insertMany = (t, rows) => insertMany(t, t === 'geo_name_aliases' ? rows.map((r) => ({ ...r, created_batch_id: 1 })) : rows);
    await expect(commit(p)).rejects.toThrow(/critical checks failed: .*geo_name_aliases: 0 rows written for correction/);
    expect(await total(p.store)).toBe(0);
  });

  test('verification reports a changed alias, a wrong source, a wrong batch, a changed batch row and a missing correction', async () => {
    const p = await dryRun(prepareWith(setup()));
    await commit(p);
    const own = await batch(p.store, CORRECTION);
    const [row] = await p.store.rows('geo_name_aliases', { created_batch_id: own.id });
    const tryChange = async (table, id, fields) => {
      const saved = JSON.stringify(p.store.data);
      await p.store.update(table, id, fields);
      const v = await verify(p);
      p.store.data = JSON.parse(saved); p.store.index = null;
      return v;
    };
    expect((await verify(p)).ok).toBe(true);
    for (const [table, id, fields] of [
      ['geo_name_aliases', row.id, { basis: 'changed' }], ['geo_name_aliases', row.id, { source_id: 1 }], ['geo_name_aliases', row.id, { created_batch_id: 1 }],
      ['geo_import_batches', own.id, { label: 'changed' }], ['geo_import_batches', own.id, { mode: 'ROLLED_BACK' }],
    ]) expect((await tryChange(table, id, fields)).ok).toBe(false);
    await rollbackBatch({ store: p.store, batchPublicId: CORRECTION });
    expect((await verify(p)).ok).toBe(false);
  });

  test('rollback: correction first, then the import; a new import then writes the correction once again, in the same batch row', async () => {
    const p = await dryRun(prepareWith(setup()));
    await commit(p);
    await expect(rollbackBatch({ store: p.store, batchPublicId: IMPORT })).rejects.toThrow(/geo_name_aliases.entity_id outside this batch/);
    const { deleted } = await rollbackBatch({ store: p.store, batchPublicId: CORRECTION });
    expect(Object.entries(deleted).filter(([, n]) => n)).toEqual([['geo_review_items', 1], ['geo_name_aliases', 1]]);
    await rollbackBatch({ store: p.store, batchPublicId: IMPORT });
    expect(await total(p.store)).toBe(0);
    const second = '22222222-2222-4333-8444-555555555555';
    await dryRun(p, p.store, second);
    await commit(p, second);
    expect(await p.store.count('geo_import_batches', { public_id: CORRECTION })).toBe(1);
    expect(await p.store.count('geo_name_aliases', { alias: 'Testapoor' })).toBe(1);
    expect((await verify(p, second)).ok).toBe(true);
  });
});

test('MySQL path (fake connection): the correction batch is inserted inside the transaction and its insertId is used', async () => {
  const p = prepareWith(setup());
  const main = { id: '7', ...batchRow(IMPORT, p.files, p.report, 'test'), finished_at: '2026-12-22 11:38:08' };
  const memory = new MemoryStore();
  const log = [];
  let nextId = 40;
  // Answers the read-backs from the recorded inserts; stops at the first count check, after every insert.
  const conn = {
    async query(sql, params = []) {
      log.push({ sql, params });
      if (sql.startsWith('SELECT * FROM `geo_import_batches`')) return [params[0] === IMPORT ? [main] : []];
      const count = /^SELECT COUNT\(\*\) AS n FROM `(\w+)`/.exec(sql);
      if (count) { if (log.some((l) => l.sql === 'START TRANSACTION')) throw new Error('stop here'); return [[{ n: 0 }]]; }
      const ins = /^INSERT INTO `(\w+)` \(([^)]*)\)/.exec(sql);
      if (ins) {
        const cols = ins[2].split(', ').map((c) => c.replace(/`/g, ''));
        for (let i = 0; i < params.length; i += cols.length) memory.data[ins[1]].push({ id: (nextId += 1), ...Object.fromEntries(cols.map((c, j) => [c, params[i + j]])) });
        return [{ insertId: nextId }];
      }
      const sel = /^SELECT `id`, `(\w+)` AS k FROM `(\w+)`/.exec(sql);
      if (sel) return [memory.data[sel[2]].map((r) => ({ id: r.id, k: r[sel[1]] }))];
      return [{ affectedRows: 1 }];
    },
  };
  await expect(commit({ ...p, store: new MysqlStore(conn, { database: 'brs_geo_rehearsal' }) })).rejects.toThrow('stop here');
  const sqls = log.map((l) => l.sql);
  const own = memory.data.geo_import_batches[0];
  expect(memory.data.geo_import_batches).toHaveLength(1);
  expect(own).toMatchObject({ public_id: CORRECTION, mode: 'COMMITTED', backup_file: 'D:/backups/x.sql', validation_report: null });
  expect(JSON.parse(own.counts)).toEqual({ geo_name_aliases: 1, geo_review_items: 1 });
  expect(sqls.findIndex((q) => q.startsWith('INSERT INTO `geo_import_batches`'))).toBeGreaterThan(sqls.indexOf('START TRANSACTION'));
  for (const t of ['geo_name_aliases', 'geo_review_items']) {
    expect(memory.data[t].filter((r) => r[batchColumn(t)] === own.id)).toHaveLength(1);
    expect(memory.data[t].filter((r) => r[batchColumn(t)] === '7')).toHaveLength(p.plan.tables[t].length - 1);
  }
  expect(sqls).toContain('ROLLBACK');
  expect(sqls).not.toContain('COMMIT');
});

test('the offline dry-run simulates the correction and the preview lists it', async () => {
  const s = setup();
  const res = await dryRunOffline({ root: s.root, corrections: [s.spec], reportDir: path.join(s.root, 'out') });
  expect(res.simulation).toMatchObject({ ok: true, corrections: { [CORRECTION]: { written: { geo_name_aliases: 1, geo_review_items: 1 } } } });
  expect(res.verification.ok).toBe(true);
  expect(fs.readFileSync(res.written.md, 'utf8')).toMatch(/### Approved corrections[\s\S]*99999999-2222-4333-8444-555555555555 \| Test correction/);
});

describe('M2 correction 1', () => {
  const [spec] = CORRECTIONS;
  const approved = JSON.parse(fs.readFileSync(spec.path, 'utf8'));
  const ROOT = path.join('D:', 'BRS', 'database', 'master-data', 'm2-geography');
  const U8 = path.join(ROOT, 'proposed', 'u8_2026-12-22');
  const real = fs.existsSync(path.join(ROOT, 'reports', 'raw_manifest.json')) && fs.existsSync(U8) ? test : test.skip;

  test('the file is the approved one, byte for byte, and git keeps its line endings', () => {
    expect(CORRECTIONS).toHaveLength(1);
    expect(sha(fs.readFileSync(spec.path))).toBe('7300861d5452c8d2d850cff1179188ab1c53f6ce78d43888b7e097eb3f83e307');
    expect(fs.readFileSync(path.join(path.dirname(spec.path), '.gitattributes'), 'utf8')).toMatch(/^\*\.json -text$/m);
  });

  real('real data: all 9 rows are planned exactly once, equal to the approved file', () => {
    const p = prepare({ root: ROOT, overlay: U8, expected: EXPECTED });
    expect(p.report.errors).toEqual([]);
    expect(p.plan.tables.geo_import_batches.map((r) => r.values)).toEqual([{ ...approved.batch, validation_report: null }]);
    const rows = correctionRows(p);
    expect(rows).toHaveLength(8);
    const back = (r) => ({ pc_no: r.refs.entity_id.key, ...r.values });
    const aliases = rows.filter((r) => r.table === 'geo_name_aliases');
    expect(aliases.map((r) => ({ ...back(r), source_code: r.refs.source_id.key }))).toEqual(approved.aliases.map((a) => ({ ...a, entity_type: 'parliamentary_constituencies' })));
    const items = rows.filter((r) => r.table === 'geo_review_items');
    expect(items.map(back)).toEqual(approved.review_items.map((i) => ({ ...i, entity_type: 'parliamentary_constituencies', review_status: 'OPEN', resolution_note: null, resolved_by_user_id: null, resolved_at: null })));
    for (const r of rows) expect(p.plan.tables[r.table].filter((x) => x.key === r.key)).toHaveLength(1);
    const names = Object.fromEntries(p.plan.tables.parliamentary_constituencies.map((r) => [r.key, r.values.name_en]));
    expect([names[5], names[13], names[14], names[16]]).toEqual(['Zahirabad', 'Nalgonda', 'Bhongir', 'Mahabubabad']);
  });

  real('real data without the correction no longer meets the expectations', () => {
    const p = prepare({ root: ROOT, overlay: U8, expected: EXPECTED, corrections: [] });
    expect(p.report.errors.map((e) => e.message.split(':')[0])).toEqual(expect.arrayContaining(['rows geo_import_batches', 'rows geo_name_aliases', 'rows geo_review_items', 'rows of approved corrections']));
  });
});
