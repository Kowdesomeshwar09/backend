#!/usr/bin/env node
'use strict';

/**
 * Geography import command (M2, proposal §11). Run from D:\BRS\backend:
 *
 *   Offline dry-run (no database; G4):
 *     node src/geo-import/cli.js import --source <m2-geography> [--overlay <dir>] --dry-run --offline [--report-dir <dir>]
 *
 *   Database modes (G5 and later, each only with separate approval):
 *     node src/geo-import/cli.js import --source <dir> [--overlay <dir>] --dry-run --database <name> [--create-staging]
 *     node src/geo-import/cli.js import --source <dir> [--overlay <dir>] --commit <batch-public-id> --database <name> --backup <dump.sql>
 *     node src/geo-import/cli.js verify --batch <batch-public-id> --source <dir> [--overlay <dir>] --database <name>
 *     node src/geo-import/cli.js rollback <batch-public-id> --database <name>
 *
 *   Database modes also need GEO_IMPORT_CONFIRM_DB=<name>; commit needs
 *   GEO_IMPORT_COMMIT_BATCH=<id>; rollback needs GEO_IMPORT_ROLLBACK_BATCH=<id>
 *   (guard.js). Reports default to <source>/reports.
 *
 * Exit codes: 0 success, 1 validation failed or refused, 2 usage error.
 */

const path = require('path');
const { checkTarget, GuardError } = require('./guard');
const { EXPECTED } = require('./constants');

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) { args._.push(a); continue; }
    const name = a.slice(2);
    if (['dry-run', 'offline', 'create-staging', 'help'].includes(name)) args[name] = true;
    else {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) throw new UsageError(`--${name} needs a value`);
      args[name] = v; i += 1;
    }
  }
  return args;
}

class UsageError extends Error {}

/** Opens a MySQL connection only after the guard has passed. Never used at G4. */
async function connect(database, env) {
  // eslint-disable-next-line global-require
  const mysql = require('mysql2/promise');
  const conn = await mysql.createConnection({
    host: env.DB_HOST, port: Number(env.DB_PORT || 3306), user: env.DB_USER, password: env.DB_PASSWORD, database,
    timezone: 'Z', dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, multipleStatements: false, charset: 'utf8mb4',
  });
  const [[row]] = await conn.query('SELECT DATABASE() AS db');
  if (row.db !== database) { await conn.end(); throw new GuardError(`connected to ${row.db}, expected ${database}`); }
  // eslint-disable-next-line global-require
  const { MysqlStore } = require('./store-mysql');
  return new MysqlStore(conn, { database });
}

async function main(argv, { env = process.env, log = console.log, connectFn = connect } = {}) {
  const args = parseArgs(argv);
  const command = args._[0];
  if (!command || args.help) { log('usage: see the header of src/geo-import/cli.js'); return 2; }
  // eslint-disable-next-line global-require
  const pipeline = require('./pipeline');
  const source = args.source ? path.resolve(args.source) : null;
  const overlay = args.overlay ? path.resolve(args.overlay) : null;
  const reportDir = args['report-dir'] ? path.resolve(args['report-dir']) : (source ? path.join(source, 'reports') : null);

  if (command === 'import' && args['dry-run'] && args.offline) {
    if (!source) throw new UsageError('--source is required');
    if (args.database) throw new UsageError('--offline and --database are exclusive');
    const res = await pipeline.dryRunOffline({ root: source, overlay, expected: EXPECTED, reportDir });
    log(`batch ${res.batchPublicId}: ${res.report.ok ? 'VALID' : 'NOT VALID'}; ${res.report.errors.length} error(s), ${res.report.warnings.length} warning(s)`);
    if (res.simulation) log(`commit simulation (in memory): ${res.simulation.skipped ? `not run (${res.simulation.skipped})` : res.simulation.ok ? 'OK' : `FAILED: ${res.simulation.error}`}`);
    if (res.verification) log(`verification: ${res.verification.ok ? 'OK' : 'FAILED'}`);
    log(`preview: ${res.written.md}`);
    return res.report.ok && (!res.simulation || res.simulation.ok) && (!res.verification || res.verification.ok) ? 0 : 1;
  }

  // Everything below needs a database and is not run at G4.
  if (command === 'import' && args['dry-run']) {
    if (!source) throw new UsageError('--source is required');
    checkTarget({ command: 'dry-run', database: args.database, env });
    const store = await connectFn(args.database, env);
    try {
      const res = await pipeline.dryRunDatabase({ store, root: source, overlay, expected: EXPECTED, reportDir, createStaging: Boolean(args['create-staging']), runBy: env.GEO_IMPORT_RUN_BY || 'geo-import cli' });
      log(`batch ${res.batchPublicId}: ${res.report.ok ? 'VALID' : 'NOT VALID'}; preview ${res.written.md}`);
      return res.report.ok ? 0 : 1;
    } finally { await store.close(); }
  }
  if (command === 'import' && args.commit) {
    if (!source) throw new UsageError('--source is required');
    checkTarget({ command: 'commit', database: args.database, batch: args.commit, env });
    const store = await connectFn(args.database, env);
    try {
      const res = await pipeline.commitDatabase({ store, root: source, overlay, expected: EXPECTED, reportDir, batchPublicId: args.commit, backupFile: args.backup ? path.resolve(args.backup) : null });
      log(`committed batch ${args.commit}; verification ${res.verification.ok ? 'OK' : 'FAILED'}; result ${res.file}`);
      return res.verification.ok ? 0 : 1;
    } finally { await store.close(); }
  }
  if (command === 'verify') {
    if (!source) throw new UsageError('--source is required');
    checkTarget({ command: 'verify', database: args.database, env });
    const store = await connectFn(args.database, env);
    try {
      const res = await pipeline.verifyDatabase({ store, root: source, overlay, expected: EXPECTED, reportDir, batchPublicId: args.batch });
      log(`verification ${res.verification.ok ? 'OK' : 'FAILED'}; result ${res.file}`);
      return res.verification.ok ? 0 : 1;
    } finally { await store.close(); }
  }
  if (command === 'rollback') {
    const batch = args._[1];
    checkTarget({ command: 'rollback', database: args.database, batch, env });
    const store = await connectFn(args.database, env);
    try {
      // eslint-disable-next-line global-require
      const { rollbackBatch } = require('./commit');
      const res = await rollbackBatch({ store, batchPublicId: batch });
      log(`rolled back batch ${batch}: ${JSON.stringify(res.deleted)}`);
      return 0;
    } finally { await store.close(); }
  }
  throw new UsageError(`unknown command ${JSON.stringify(argv.join(' '))}`);
}

if (require.main === module) {
  // Credentials for database modes come from backend/.env; DB_NAME is never used (--database is explicit).
  // eslint-disable-next-line global-require
  require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), quiet: true });
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((err) => {
    console.error(`${err.code || err.name}: ${err.message}`);
    process.exitCode = err instanceof UsageError ? 2 : 1;
  });
}

module.exports = { main, parseArgs, UsageError };
