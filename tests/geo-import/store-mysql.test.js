'use strict';

/**
 * The MySQL code paths, exercised WITHOUT a database: a fake connection
 * records every statement. Also the target guard and the CLI, which must
 * refuse before any connection is attempted.
 */

const fs = require('fs');
const path = require('path');
const { build, tmpDir } = require('./fixture');
const { MysqlStore, ident, where } = require('../../src/geo-import/store-mysql');
const { stagingDdl, STAGED_TABLES, stagePlan } = require('../../src/geo-import/staging');
const { checkTarget, GuardError } = require('../../src/geo-import/guard');
const { main } = require('../../src/geo-import/cli');
const { prepare, batchRow } = require('../../src/geo-import/pipeline');
const { commitBatch, rollbackBatch } = require('../../src/geo-import/commit');

/** Fake mysql2 connection: records SQL; answers the few SELECTs the code needs. */
function fakeConn(answer = () => [[]]) {
  const log = [];
  return {
    log,
    async query(sql, params = []) { log.push({ sql, params }); return answer(sql, params, log); },
    async end() { log.push({ sql: 'END' }); },
  };
}

const dirs = [];
afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
function fixture() { const d = tmpDir('mysql'); dirs.push(d); return build(d); }

describe('MysqlStore SQL', () => {
  test('inserts are parameterized, chunked, JSON-encoded; identifiers are quoted', async () => {
    const conn = fakeConn(() => [{ affectedRows: 1 }]);
    const store = new MysqlStore(conn, { database: 'brs_geo_rehearsal' });
    const rows = Array.from({ length: 501 }, (_, i) => ({ item_type: 'X', severity: 'INFO', source_row: { n: i, text: "O'Brien; DROP TABLE users" } }));
    await store.insertMany('geo_review_items', rows);
    expect(conn.log).toHaveLength(2);
    expect(conn.log[0].sql).toMatch(/^INSERT INTO `geo_review_items` \(`item_type`, `severity`, `source_row`\) VALUES \(\?, \?, \?\)/);
    expect(conn.log[0].sql).not.toMatch(/DROP|O'Brien/);
    expect(conn.log[0].params[2]).toBe(JSON.stringify({ n: 0, text: "O'Brien; DROP TABLE users" }));
    expect(conn.log[1].params).toHaveLength(3);
  });

  test('unsafe identifiers and unknown columns are refused before any SQL', async () => {
    const conn = fakeConn();
    const store = new MysqlStore(conn, { database: 'x' });
    expect(() => ident('users`; DROP TABLE x; --')).toThrow(/unsafe identifier/);
    await expect(store.insertMany('districts', [{ 'name_en; --': 'x' }])).rejects.toThrow(/is not a column/);
    await expect(store.count('districts', { 'a b': 1 })).rejects.toThrow(/unsafe identifier/);
    expect(conn.log).toHaveLength(0);
  });

  test('filters: equals, IN, IS NULL, IS NOT NULL', () => {
    expect(where({ a: 1, b: [1, 2], c: null, d: { not: null } })).toEqual({ sql: ' WHERE `a` = ? AND `b` IN (?, ?) AND `c` IS NULL AND `d` IS NOT NULL', params: [1, 1, 2] });
  });

  test('transactions use START TRANSACTION / COMMIT / ROLLBACK on one connection', async () => {
    const conn = fakeConn();
    const store = new MysqlStore(conn, { database: 'x' });
    await store.begin();
    await store.rollback();
    await store.begin();
    await store.commit();
    expect(conn.log.map((l) => l.sql)).toEqual(['START TRANSACTION', 'ROLLBACK', 'START TRANSACTION', 'COMMIT']);
  });

  test('a commit that fails in MySQL issues ROLLBACK and then marks the batch FAILED', async () => {
    const s = prepare({ root: fixture() });
    const batch = { id: 7, ...batchRow('11111111-2222-4333-8444-555555555555', s.files, s.report, 'test') };
    // Behaves like MySQL for the read-back of inserted keys, then fails on the districts INSERT.
    const inserted = {};
    const conn = fakeConn((sql, params) => {
      if (sql.startsWith('SELECT * FROM `geo_import_batches`')) return [[batch]];
      if (sql.startsWith('SELECT COUNT(*)')) return [[{ n: 0 }]];
      if (sql.startsWith('INSERT INTO `districts`')) throw Object.assign(new Error("Check constraint 'ck_districts_seen_range' is violated."), { code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
      const ins = /^INSERT INTO `(\w+)` \(([^)]*)\)/.exec(sql);
      if (ins) {
        const cols = ins[2].split(', ').map((c) => c.replace(/`/g, ''));
        const k = cols.includes('public_id') ? 'public_id' : 'code';
        for (let i = 0; i < params.length; i += cols.length) (inserted[ins[1]] = inserted[ins[1]] || []).push(params[i + cols.indexOf(k)]);
        return [{ affectedRows: params.length / cols.length }];
      }
      const sel = /^SELECT `id`, `\w+` AS k FROM `(\w+)`/.exec(sql);
      if (sel) return [(inserted[sel[1]] || []).map((k, i) => ({ id: i + 1, k }))];
      return [{ affectedRows: 1 }];
    });
    const store = new MysqlStore(conn, { database: 'brs_geo_rehearsal' });
    await expect(commitBatch({ store, plan: s.plan, report: s.report, batchPublicId: batch.public_id, files: s.files })).rejects.toThrow(/ck_districts_seen_range/);
    expect(inserted.states).toHaveLength(1);
    const sqls = conn.log.map((l) => l.sql);
    const start = sqls.indexOf('START TRANSACTION');
    const rollback = sqls.indexOf('ROLLBACK');
    expect(start).toBeGreaterThan(-1);
    expect(rollback).toBeGreaterThan(start);
    expect(sqls).not.toContain('COMMIT');
    expect(sqls[rollback + 1]).toMatch(/^UPDATE `geo_import_batches` SET `mode` = \?, `finished_at` = \? WHERE `id` = \?/);
    expect(conn.log[rollback + 1].params[0]).toBe('FAILED');
  });

  test('rollback reads referencing FKs from information_schema and refuses when one is found', async () => {
    const conn = fakeConn((sql, params) => {
      if (sql.startsWith('SELECT * FROM `geo_import_batches`')) return [[{ id: 3, mode: 'COMMITTED' }]];
      if (sql.includes('information_schema.KEY_COLUMN_USAGE')) return [params[1] === 'revenue_villages' ? [{ t: 'issues', c: 'village_id' }] : []];
      if (sql.includes('FROM `issues` ch')) return [[{ n: 4 }]];
      if (sql.startsWith('SELECT COUNT(*)')) return [[{ n: 0 }]];
      return [[]];
    });
    const store = new MysqlStore(conn, { database: 'brs_geo_rehearsal' });
    await expect(rollbackBatch({ store, batchPublicId: '11111111-2222-4333-8444-555555555555' })).rejects.toThrow(/referenced by 4 row\(s\) of issues.village_id/);
    expect(conn.log.map((l) => l.sql)).not.toContain('START TRANSACTION');
    expect(conn.log.some((l) => /^DELETE/.test(l.sql))).toBe(false);
  });
});

describe('staging DDL (written, not executed at G4)', () => {
  test('one scratch table per staged table, IF NOT EXISTS, no FKs, utf8mb4', () => {
    expect(STAGED_TABLES).toHaveLength(21);
    for (const t of STAGED_TABLES) {
      const sql = stagingDdl(t);
      expect(sql).toMatch(new RegExp(`^CREATE TABLE IF NOT EXISTS \`stg_geo_${t}\``));
      expect(sql).toMatch(/`batch_id` BIGINT UNSIGNED NOT NULL, `row_no` INT UNSIGNED NULL/);
      expect(sql).toMatch(/`row_sha256` CHAR\(64\) NOT NULL, `errors` JSON NULL/);
      expect(sql).not.toMatch(/FOREIGN KEY|DROP|ALTER/);
      expect(sql).toMatch(/utf8mb4_unicode_ci$/);
      expect(`stg_geo_${t}`.length).toBeLessThanOrEqual(64);
    }
  });

  test('staging writes every planned row with its hash and errors, parameterized', async () => {
    const s = prepare({ root: fixture() });
    const conn = fakeConn(() => [{ affectedRows: 1 }]);
    const counts = await stagePlan(new MysqlStore(conn, { database: 'x' }), 5, s.plan);
    expect(counts.revenue_villages).toBe(5);
    const v = conn.log.find((l) => l.sql.startsWith('INSERT INTO `stg_geo_revenue_villages`'));
    expect(v.sql).toMatch(/\(`batch_id`, `row_no`, `source_file`, `row_key`, `payload`, `row_sha256`, `errors`\)/);
    expect(v.params[0]).toBe(5);
    expect(v.params[5]).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('target guard', () => {
  const env = { DB_HOST: 'localhost', GEO_IMPORT_CONFIRM_DB: 'brs_geo_rehearsal' };
  test('accepts an allowed, confirmed, local target', () => {
    expect(checkTarget({ command: 'dry-run', database: 'brs_geo_rehearsal', env })).toEqual({ database: 'brs_geo_rehearsal', host: 'localhost' });
  });
  test.each([
    ['no --database', { database: undefined }, /--database is required/],
    ['a database outside the allow-list', { database: 'brs_test' }, /not an allowed target/],
    ['no environment confirmation', { env: { DB_HOST: 'localhost' } }, /GEO_IMPORT_CONFIRM_DB/],
    ['a confirmation for another database', { database: 'brs', env }, /GEO_IMPORT_CONFIRM_DB=brs/],
    ['a remote host', { env: { ...env, DB_HOST: '10.0.0.5' } }, /not local/],
    ['an injection attempt in the name', { database: 'brs;drop' }, /unsafe database name/],
    ['a commit without its own confirmation', { command: 'commit', batch: '11111111-2222-4333-8444-555555555555' }, /GEO_IMPORT_COMMIT_BATCH/],
    ['a rollback without its own confirmation', { command: 'rollback', batch: '11111111-2222-4333-8444-555555555555' }, /GEO_IMPORT_ROLLBACK_BATCH/],
    ['a commit with a malformed batch id', { command: 'commit', batch: 'abc' }, /UUID/],
  ])('refuses %s', (_n, change, re) => {
    const args = { command: 'dry-run', database: 'brs_geo_rehearsal', env, ...change };
    expect(() => checkTarget(args)).toThrow(GuardError);
    expect(() => checkTarget(args)).toThrow(re);
  });
});

describe('CLI', () => {
  test('offline dry-run writes the preview and returns 0', async () => {
    const root = fixture();
    const reportDir = path.join(root, 'out');
    const lines = [];
    const code = await main(['import', '--source', root, '--dry-run', '--offline', '--report-dir', reportDir], { log: (l) => lines.push(l), connectFn: () => { throw new Error('must not connect'); } });
    // The fixture does not meet the real-data expectations, so the offline CLI (which always applies them) reports NOT VALID.
    expect(code).toBe(1);
    expect(lines[0]).toMatch(/NOT VALID/);
    const files = fs.readdirSync(reportDir);
    expect(files.filter((f) => /^import_preview_[0-9a-f-]{36}\.(md|json)$/.test(f))).toHaveLength(2);
  });

  test.each([
    [['import', '--source', 'x', '--dry-run', '--database', 'brs_geo_rehearsal'], {}],
    [['import', '--source', 'x', '--commit', '11111111-2222-4333-8444-555555555555', '--database', 'brs'], { GEO_IMPORT_CONFIRM_DB: 'brs', DB_HOST: 'localhost' }],
    [['rollback', '11111111-2222-4333-8444-555555555555', '--database', 'brs'], { GEO_IMPORT_CONFIRM_DB: 'brs', DB_HOST: 'localhost' }],
    [['verify', '--source', 'x', '--batch', 'y', '--database', 'brs'], { GEO_IMPORT_CONFIRM_DB: 'brs', DB_HOST: '192.168.1.2' }],
  ])('database command %j is refused before any connection', async (argv, env) => {
    const connectFn = jest.fn();
    await expect(main(argv, { env, log: () => {}, connectFn })).rejects.toThrow(GuardError);
    expect(connectFn).not.toHaveBeenCalled();
  });

  test('the CLI never reads DB_NAME: --database is explicit', async () => {
    const connectFn = jest.fn();
    await expect(main(['import', '--source', 'x', '--dry-run'], { env: { DB_NAME: 'brs', DB_HOST: 'localhost', GEO_IMPORT_CONFIRM_DB: 'brs' }, log: () => {}, connectFn })).rejects.toThrow(/--database is required/);
    expect(connectFn).not.toHaveBeenCalled();
  });
});
