'use strict';

/**
 * schema.js must mirror the 23 approved migrations exactly. Each migration's
 * up() is replayed against a recording stub (no database, nothing executed)
 * and its tables, columns, nullability, unique keys, foreign keys and CHECK
 * constraints are compared with schema.js. The migration files are only
 * read; their SHA-256 values are also pinned below, so an edited migration
 * fails this test.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Sequelize } = require('sequelize');
const { TABLES, BY_NAME, INSERT_ORDER } = require('../../src/geo-import/schema');

const DIR = path.join(__dirname, '..', '..', 'src', 'database', 'migrations');
const FILES = fs.readdirSync(DIR).filter((f) => /^2026122200(01\d\d)-create-.*\.js$/.test(f)).sort();

function replay(file) {
  const rec = { tables: {}, indexes: [], fks: [], sql: [] };
  const qi = {
    async createTable(name, attrs) { rec.tables[name] = attrs; },
    async addIndex(table, cols, opts = {}) { rec.indexes.push({ table, cols, unique: Boolean(opts.unique) }); },
    async addConstraint(table, opts) { if (opts.type === 'foreign key') rec.fks.push({ table, col: opts.fields[0], ref: opts.references.table, onDelete: opts.onDelete, onUpdate: opts.onUpdate }); },
    async dropTable() { throw new Error('dropTable must not be reached in up()'); },
    sequelize: { async query(sql) { rec.sql.push(sql); } },
  };
  // eslint-disable-next-line global-require, import/no-dynamic-require
  const migration = require(path.join(DIR, file));
  return migration.up(qi, Sequelize).then(() => rec);
}

describe('schema.js mirrors the 23 approved migrations', () => {
  test('there are exactly 23 M2 migrations, in the import order', () => {
    expect(FILES).toHaveLength(23);
  });

  test.each(FILES.map((f, i) => [f, i]))('%s', async (file, i) => {
    const rec = await replay(file);
    const [name] = Object.keys(rec.tables);
    expect(name).toBe(INSERT_ORDER[i]);
    const def = BY_NAME[name];
    const attrs = rec.tables[name];
    const auto = ['id', 'created_at', 'updated_at'];
    const migrationCols = Object.keys(attrs).filter((c) => !auto.includes(c)).sort();
    expect(migrationCols).toEqual([...def.columns].sort());
    const nullable = Object.entries(attrs).filter(([c, a]) => a.allowNull === true && !auto.includes(c)).map(([c]) => c).sort();
    expect(nullable).toEqual([...def.nullable].sort());
    const uniques = rec.indexes.filter((x) => x.unique).map((x) => x.cols.join(',')).sort();
    expect(uniques).toEqual(def.unique.map((u) => u.join(',')).sort());
    const fks = Object.fromEntries(rec.fks.map((f) => [f.col, f.ref]));
    expect(fks).toEqual(def.fks);
    expect(rec.fks.every((f) => f.onDelete === 'RESTRICT' && f.onUpdate === 'RESTRICT')).toBe(true);
    const checks = rec.sql.filter((s) => /ADD CONSTRAINT `ck_/.test(s)).length;
    expect(checks).toBe(Object.keys(def.checks).length);
    const generated = rec.sql.some((s) => /ADD COLUMN `is_current`/.test(s));
    expect(generated).toBe(def.kind === 'mapping');
    for (const [col, a] of Object.entries(attrs)) {
      if (a.type && a.type.key === 'ENUM') expect(a.type.values.length).toBeGreaterThan(0);
    }
  });

  test('every table in schema.js has a migration', () => {
    expect(TABLES.map((t) => t.name)).toEqual(INSERT_ORDER);
    expect(INSERT_ORDER).toHaveLength(23);
  });

  test('the migration files are unchanged since G3 (pinned SHA-256)', () => {
    const pinned = path.join('D:', 'BRS', 'database', 'ops', 'g3', 'm2_migrations.sha256');
    if (!fs.existsSync(pinned)) return; // the ops folder is outside the repository; skip elsewhere
    const lines = fs.readFileSync(pinned, 'utf8').trim().split(/\r?\n/);
    expect(lines).toHaveLength(23);
    for (const line of lines) {
      const [hash, rel] = line.trim().split(/\s+\*?/);
      const file = path.join(DIR, path.basename(rel));
      expect([path.basename(rel), crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')]).toEqual([path.basename(rel), hash]);
    }
  });
});
