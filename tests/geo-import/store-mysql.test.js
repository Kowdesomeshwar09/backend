'use strict';

/**
 * The MySQL code paths, exercised WITHOUT a database: a fake connection
 * records every statement. Also the target guard and the CLI, which must
 * refuse before any connection is attempted.
 */

const fs = require('fs');
const path = require('path');
const { build, tmpDir } = require('./fixture');
const { MysqlStore, openStore, SESSION_TIME_ZONE, ident, where } = require('../../src/geo-import/store-mysql');
const { stagingDdl, STAGED_TABLES, STAGING_TABLE_NAMES, stagePlan, createStagingTables, cleanupStaging, assertStagingTable } = require('../../src/geo-import/staging');
const { INSERT_ORDER } = require('../../src/geo-import/schema');
const { checkTarget, GuardError } = require('../../src/geo-import/guard');
const { main } = require('../../src/geo-import/cli');
const { prepare, batchRow, dryRunDatabase, DryRunStopped } = require('../../src/geo-import/pipeline');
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
    const batch = { id: 7, ...batchRow('11111111-2222-4333-8444-555555555555', s.files, s.report, 'test'), finished_at: '2026-12-22 11:38:08' };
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
    const counts = await stagePlan(new MysqlStore(conn, { database: 'brs_geo_rehearsal' }), 5, s.plan);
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
    ['a confirmation for another database', { env: { ...env, GEO_IMPORT_CONFIRM_DB: 'brs' } }, /GEO_IMPORT_CONFIRM_DB=brs_geo_rehearsal/],
    ['a remote host', { env: { ...env, DB_HOST: '10.0.0.5' } }, /not local/],
    ['an injection attempt in the name', { database: 'brs;drop' }, /unsafe database name/],
    ['a commit without its own confirmation', { command: 'commit', batch: '11111111-2222-4333-8444-555555555555' }, /GEO_IMPORT_COMMIT_BATCH/],
    ['a rollback without its own confirmation', { command: 'rollback', batch: '11111111-2222-4333-8444-555555555555' }, /GEO_IMPORT_ROLLBACK_BATCH/],
    ['a commit with a malformed batch id', { command: 'commit', batch: 'abc' }, /UUID/],
    ['staging in brs (F3)', { database: 'brs', createStaging: true, env: { DB_HOST: 'localhost', GEO_IMPORT_CONFIRM_DB: 'brs' } }, /brs is locked until gate G7/],
    ['a staging cleanup in brs (F3)', { command: 'cleanup-staging', database: 'brs', batch: '11111111-2222-4333-8444-555555555555', env: { DB_HOST: 'localhost', GEO_IMPORT_CONFIRM_DB: 'brs', GEO_IMPORT_CLEANUP_BATCH: '11111111-2222-4333-8444-555555555555' } }, /brs is locked until gate G7/],
    ['a staging cleanup without its own confirmation', { command: 'cleanup-staging', batch: '11111111-2222-4333-8444-555555555555' }, /GEO_IMPORT_CLEANUP_BATCH/],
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
    [['import', '--source', 'x', '--dry-run', '--create-staging', '--database', 'brs'], { GEO_IMPORT_CONFIRM_DB: 'brs', DB_HOST: 'localhost' }],
    [['cleanup-staging', '11111111-2222-4333-8444-555555555555', '--database', 'brs'], { GEO_IMPORT_CONFIRM_DB: 'brs', DB_HOST: 'localhost', GEO_IMPORT_CLEANUP_BATCH: '11111111-2222-4333-8444-555555555555' }],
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

/**
 * A fake rehearsal database for the G5 dry-run: remembers how many rows were
 * inserted into each table, answers COUNT(*) from that, and can be told to
 * lose staged rows or to report a master table that changes.
 */
function rehearsalConn({ loseStaged = null, masterDrift = null } = {}) {
  const rows = {};
  let countsAsked = 0;
  return fakeConn((sql, params) => {
    let m = /^INSERT INTO `([a-z0-9_]+)` \(([^)]*)\) VALUES/.exec(sql);
    if (m) {
      const n = params.length / m[2].split(',').length;
      rows[m[1]] = (rows[m[1]] || 0) + n;
      return [{ insertId: 7, affectedRows: n }];
    }
    m = /^SELECT COUNT\(\*\) AS n FROM `([a-z0-9_]+)`/.exec(sql);
    if (m) {
      countsAsked += 1;
      let n = rows[m[1]] || 0;
      if (m[1] === loseStaged) n -= 1;
      if (m[1] === masterDrift && countsAsked > 22) n += 1;
      return [[{ n }]];
    }
    return [{ affectedRows: 0 }];
  });
}
const writes = (conn) => conn.log.filter((l) => /^(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|REPLACE)\b/.test(l.sql));
const MASTER = INSERT_ORDER.filter((t) => t !== 'geo_import_batches');

describe('G5 database dry-run with staging (F2, F3), against a fake rehearsal database', () => {
  test('writes ONE DRY_RUN batch row and the staging tables only; staged counts are read back and equal the plan', async () => {
    const root = fixture();
    const conn = rehearsalConn();
    const res = await dryRunDatabase({ store: new MysqlStore(conn, { database: 'brs_geo_rehearsal' }), root, expected: null, reportDir: path.join(root, 'out'), createStaging: true, runBy: 'test' });
    const w = writes(conn);
    const batchInserts = w.filter((l) => l.sql.startsWith('INSERT INTO `geo_import_batches`'));
    expect(batchInserts).toHaveLength(1);
    expect(batchInserts[0].params).toContain('DRY_RUN');
    expect(w.filter((l) => l.sql.startsWith('UPDATE'))).toEqual([expect.objectContaining({ sql: 'UPDATE `geo_import_batches` SET `finished_at` = ? WHERE `id` = ?' })]);
    for (const l of w) {
      const t = /^(?:INSERT INTO|UPDATE|DELETE FROM|DROP TABLE) `([a-z0-9_]+)`/.exec(l.sql)[1];
      expect(t === 'geo_import_batches' || STAGING_TABLE_NAMES.includes(t)).toBe(true);
    }
    expect(w.some((l) => MASTER.some((t) => l.sql.includes(`\`${t}\``) && !l.sql.includes(`stg_geo_${t}`)))).toBe(false);
    for (const t of STAGED_TABLES) expect(res.stagedReadBack[t]).toBe((res.plan.tables[t] || []).length);
    expect(res.masterAfter).toEqual(res.masterBefore);
    expect(conn.log.filter((l) => l.sql.startsWith('CREATE TABLE IF NOT EXISTS `stg_geo_'))).toHaveLength(21);
  });

  test('a validation error stops the run before any SQL at all', async () => {
    const root = build(tmpDir('mysql'), (d) => { d.research_ulbs_to_check = null; });
    dirs.push(root);
    const conn = rehearsalConn();
    await expect(dryRunDatabase({ store: new MysqlStore(conn, { database: 'brs_geo_rehearsal' }), root, expected: null, reportDir: path.join(root, 'out'), createStaging: true, runBy: 'test' })).rejects.toThrow(/validation found 1 error\(s\); nothing was written to brs_geo_rehearsal/);
    expect(conn.log).toEqual([]);
  });

  test('a staged count that differs from the plan stops the run; finished_at is not set', async () => {
    const root = fixture();
    const conn = rehearsalConn({ loseStaged: 'stg_geo_ulb_wards' });
    await expect(dryRunDatabase({ store: new MysqlStore(conn, { database: 'brs_geo_rehearsal' }), root, expected: null, reportDir: path.join(root, 'out'), createStaging: true, runBy: 'test' })).rejects.toThrow(DryRunStopped);
    expect(writes(conn).some((l) => l.sql.startsWith('UPDATE'))).toBe(false);
  });

  test('a master table whose row count changes during the run stops it', async () => {
    const root = fixture();
    const conn = rehearsalConn({ masterDrift: 'districts' });
    await expect(dryRunDatabase({ store: new MysqlStore(conn, { database: 'brs_geo_rehearsal' }), root, expected: null, reportDir: path.join(root, 'out'), createStaging: true, runBy: 'test' })).rejects.toThrow(/master table row counts changed during the dry-run: districts/);
  });

  test('staging is refused in any database but brs_geo_rehearsal, before any SQL', async () => {
    const s = prepare({ root: fixture() });
    for (const db of ['brs', 'other']) {
      const conn = fakeConn();
      await expect(createStagingTables(new MysqlStore(conn, { database: db }))).rejects.toThrow(/allowed only in brs_geo_rehearsal/);
      await expect(stagePlan(new MysqlStore(conn, { database: db }), 1, s.plan)).rejects.toThrow(/allowed only in brs_geo_rehearsal/);
      await expect(cleanupStaging(new MysqlStore(conn, { database: db }), 1)).rejects.toThrow(/allowed only in brs_geo_rehearsal/);
      expect(conn.log).toEqual([]);
    }
  });
});

describe('batch-specific staging cleanup (F3)', () => {
  test('deletes only that batch\'s rows, only from the 21 stg_geo_* tables; drops nothing by default', async () => {
    const conn = fakeConn((sql) => (sql.startsWith('DELETE') ? [{ affectedRows: 3 }] : [[{ n: 0 }]]));
    const res = await cleanupStaging(new MysqlStore(conn, { database: 'brs_geo_rehearsal' }), 42);
    expect(conn.log).toHaveLength(21);
    for (const l of conn.log) {
      expect(l.sql).toMatch(/^DELETE FROM `stg_geo_[a-z_]+` WHERE `batch_id` = \?$/);
      expect(l.params).toEqual([42]);
    }
    expect(res.dropped).toEqual([]);
    expect(Object.values(res.deleted).every((n) => n === 3)).toBe(true);
  });

  test('--drop-empty drops a staging table only when no batch has rows left in it', async () => {
    const conn = fakeConn((sql) => (sql.startsWith('SELECT COUNT') ? [[{ n: sql.includes('stg_geo_ulb_wards') ? 5 : 0 }]] : [{ affectedRows: 0 }]));
    const res = await cleanupStaging(new MysqlStore(conn, { database: 'brs_geo_rehearsal' }), 42, { dropEmpty: true });
    expect(res.dropped).toHaveLength(20);
    expect(res.dropped).not.toContain('stg_geo_ulb_wards');
    expect(conn.log.filter((l) => l.sql.startsWith('DROP')).every((l) => /^DROP TABLE `stg_geo_[a-z_]+`$/.test(l.sql))).toBe(true);
  });

  test('a master table name is never accepted as a staging table', () => {
    for (const t of INSERT_ORDER) expect(() => assertStagingTable(t)).toThrow(/is not a staging table/);
    expect(() => assertStagingTable('stg_geo_users')).toThrow(/is not a staging table/);
    expect(assertStagingTable('stg_geo_districts')).toBe('stg_geo_districts');
  });

  test('a bad batch id is refused before any SQL', async () => {
    const conn = fakeConn();
    await expect(cleanupStaging(new MysqlStore(conn, { database: 'brs_geo_rehearsal' }), 'x')).rejects.toThrow(/bad batch id/);
    expect(conn.log).toEqual([]);
  });
});

describe('R5: brs is locked until gate G7, even with every confirmation set', () => {
  const ID = '11111111-2222-4333-8444-555555555555';
  const env = { DB_HOST: 'localhost', GEO_IMPORT_CONFIRM_DB: 'brs', GEO_IMPORT_COMMIT_BATCH: ID, GEO_IMPORT_ROLLBACK_BATCH: ID, GEO_IMPORT_CLEANUP_BATCH: ID };
  test.each([
    ['dry-run', ['import', '--source', 'x', '--dry-run']],
    ['commit', ['import', '--source', 'x', '--commit', ID, '--backup', 'b.sql']],
    ['verify', ['verify', '--source', 'x', '--batch', ID]],
    ['rollback', ['rollback', ID]],
    ['cleanup-staging', ['cleanup-staging', ID]],
  ])('%s is refused before any connection', async (command, argv) => {
    const connectFn = jest.fn();
    await expect(main([...argv, '--database', 'brs'], { env, log: () => {}, connectFn })).rejects.toThrow(`brs is locked until gate G7 is approved: ${command} refused`);
    expect(connectFn).not.toHaveBeenCalled();
  });
});

describe('R1: the importer session uses UTC, like the application', () => {
  const session = ({ db = 'brs_geo_rehearsal', tz = '+00:00' } = {}) => fakeConn((sql) => [[sql.includes('DATABASE()') ? { db } : { tz }]]);

  test('the time zone equals the Sequelize setting in src/config/database.js', () => {
    // eslint-disable-next-line global-require
    const app = require('../../src/config/database');
    expect(SESSION_TIME_ZONE).toBe(app.production.timezone);
    expect(SESSION_TIME_ZONE).toBe(app.development.timezone);
  });

  test('openStore checks the database, sets UTC, reads it back, and only then returns a store', async () => {
    const conn = session();
    const store = await openStore(conn, 'brs_geo_rehearsal');
    expect(store).toBeInstanceOf(MysqlStore);
    expect(conn.log.map((l) => l.sql)).toEqual(['SELECT DATABASE() AS db', 'SET time_zone = ?', 'SELECT @@session.time_zone AS tz']);
    expect(conn.log[1].params).toEqual(['+00:00']);
  });

  test('refuses another database (before setting anything) or a time zone that did not hold', async () => {
    const wrong = session({ db: 'brs' });
    await expect(openStore(wrong, 'brs_geo_rehearsal')).rejects.toThrow(/connected to brs, expected brs_geo_rehearsal/);
    expect(wrong.log).toHaveLength(1);
    await expect(openStore(session({ tz: 'SYSTEM' }), 'brs_geo_rehearsal')).rejects.toThrow(/session time zone is SYSTEM/);
  });
});

test('R4: a connection that also fails to close does not hide the original error', async () => {
  const ID = '11111111-2222-4333-8444-555555555555';
  const lines = [];
  const store = { findOne: async () => { throw new Error('original problem'); }, close: async () => { throw new Error('already closed'); } };
  const env = { DB_HOST: 'localhost', GEO_IMPORT_CONFIRM_DB: 'brs_geo_rehearsal', GEO_IMPORT_ROLLBACK_BATCH: ID };
  await expect(main(['rollback', ID, '--database', 'brs_geo_rehearsal'], { env, log: (l) => lines.push(l), connectFn: async () => store })).rejects.toThrow('original problem');
  expect(lines).toEqual(['warning: closing the connection failed: already closed']);
});
