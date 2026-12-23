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
 *     node src/geo-import/cli.js cleanup-staging <batch-public-id> --database brs_geo_rehearsal [--drop-empty]
 *
 *   --create-staging and cleanup-staging are allowed only for brs_geo_rehearsal (F3).
 *   cleanup-staging needs GEO_IMPORT_CLEANUP_BATCH=<id>; it deletes that batch's
 *   rows from the stg_geo_* tables only.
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
    if (['dry-run', 'offline', 'create-staging', 'drop-empty', 'help'].includes(name)) args[name] = true;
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
  // eslint-disable-next-line global-require
  const { openStore } = require('./store-mysql');
  try { return await openStore(conn, database); } catch (err) { conn.destroy(); throw err; }
}

/** Runs fn with the store, then closes it. A failing close never replaces the error fn threw. */
async function withStore(store, fn, log) {
  try { return await fn(store); } finally {
    try { await store.close(); } catch (err) { log(`warning: closing the connection failed: ${err.message}`); }
  }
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
    checkTarget({ command: 'dry-run', database: args.database, env, createStaging: Boolean(args['create-staging']) });
    return withStore(await connectFn(args.database, env), async (store) => {
      const res = await pipeline.dryRunDatabase({ store, root: source, overlay, expected: EXPECTED, reportDir, createStaging: Boolean(args['create-staging']), runBy: env.GEO_IMPORT_RUN_BY || 'geo-import cli' });
      log(`batch ${res.batchPublicId} (id ${res.batchId}): ${res.report.ok ? 'VALID' : 'NOT VALID'}; ${res.report.errors.length} error(s), ${res.report.warnings.length} warning(s)`);
      if (res.stagedReadBack) log(`staged (read back): ${JSON.stringify(res.stagedReadBack)}`);
      log(`master tables unchanged: ${JSON.stringify(res.masterAfter)}`);
      log(`preview: ${res.written.md}`);
      return res.report.ok ? 0 : 1;
    }, log);
  }
  if (command === 'import' && args.commit) {
    if (!source) throw new UsageError('--source is required');
    checkTarget({ command: 'commit', database: args.database, batch: args.commit, env });
    return withStore(await connectFn(args.database, env), async (store) => {
      const res = await pipeline.commitDatabase({ store, root: source, overlay, expected: EXPECTED, reportDir, batchPublicId: args.commit, backupFile: args.backup ? path.resolve(args.backup) : null });
      for (const [key, c] of Object.entries(res.corrections)) log(`correction ${key} (batch id ${c.id}): ${JSON.stringify(c.written)}`);
      log(`committed batch ${args.commit}; verification ${res.verification.ok ? 'OK' : 'FAILED'}; result ${res.file}`);
      return res.verification.ok ? 0 : 1;
    }, log);
  }
  if (command === 'verify') {
    if (!source) throw new UsageError('--source is required');
    checkTarget({ command: 'verify', database: args.database, env });
    return withStore(await connectFn(args.database, env), async (store) => {
      const res = await pipeline.verifyDatabase({ store, root: source, overlay, expected: EXPECTED, reportDir, batchPublicId: args.batch });
      log(`verification ${res.verification.ok ? 'OK' : 'FAILED'}; result ${res.file}`);
      return res.verification.ok ? 0 : 1;
    }, log);
  }
  if (command === 'rollback') {
    const batch = args._[1];
    checkTarget({ command: 'rollback', database: args.database, batch, env });
    return withStore(await connectFn(args.database, env), async (store) => {
      // eslint-disable-next-line global-require
      const { rollbackBatch } = require('./commit');
      const res = await rollbackBatch({ store, batchPublicId: batch });
      log(`rolled back batch ${batch}: ${JSON.stringify(res.deleted)}`);
      return 0;
    }, log);
  }
  if (command === 'cleanup-staging') {
    const batch = args._[1];
    checkTarget({ command: 'cleanup-staging', database: args.database, batch, env });
    return withStore(await connectFn(args.database, env), async (store) => {
      const row = await store.findOne('geo_import_batches', { public_id: batch });
      if (!row) throw new GuardError(`batch ${batch} not found in ${args.database}`);
      // eslint-disable-next-line global-require
      const { cleanupStaging } = require('./staging');
      const res = await cleanupStaging(store, Number(row.id), { dropEmpty: Boolean(args['drop-empty']) });
      log(`staging cleaned for batch ${batch}: deleted ${JSON.stringify(res.deleted)}; dropped ${res.dropped.length ? res.dropped.join(', ') : 'none'}`);
      return 0;
    }, log);
  }
  throw new UsageError(`unknown command ${JSON.stringify(argv.join(' '))}`);
}

if (require.main === module) {
  // Credentials for database modes come from backend/.env; DB_NAME is never used (--database is explicit).
  // eslint-disable-next-line global-require
  require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), quiet: true });
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((err) => {
    console.error(`${err.code || err.name}: ${err.message}`);
    for (const e of err.cleanupErrors || []) console.error(`  then, while cleaning up: ${e}`);
    process.exitCode = err instanceof UsageError ? 2 : 1;
  });
}

module.exports = { main, parseArgs, UsageError };
