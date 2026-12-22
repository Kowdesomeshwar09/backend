'use strict';

/**
 * Database target guard. Runs BEFORE any connection is created.
 *
 * A database command needs all of:
 *   --database <name>                  explicit; DB_NAME from .env is never used
 *   name in ALLOWED_DATABASES          the two G5 targets only
 *   GEO_IMPORT_CONFIRM_DB=<name>       environment confirmation of the same name
 *   DB_HOST is local                   localhost / 127.0.0.1 / ::1
 * and, for the irreversible commands,
 *   commit:   GEO_IMPORT_COMMIT_BATCH=<batch-public-id>
 *   rollback: GEO_IMPORT_ROLLBACK_BATCH=<batch-public-id>
 */

const ALLOWED_DATABASES = ['brs_geo_rehearsal', 'brs'];
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

class GuardError extends Error {
  constructor(message) { super(message); this.code = 'GUARD'; }
}

function checkTarget({ command, database, batch = null, env }) {
  if (!database) throw new GuardError('--database is required for a database command (DB_NAME from .env is never used)');
  if (!/^[a-z0-9_]+$/.test(database)) throw new GuardError(`unsafe database name ${JSON.stringify(database)}`);
  if (!ALLOWED_DATABASES.includes(database)) throw new GuardError(`database ${database} is not an allowed target (${ALLOWED_DATABASES.join(', ')})`);
  if (env.GEO_IMPORT_CONFIRM_DB !== database) throw new GuardError(`set GEO_IMPORT_CONFIRM_DB=${database} to confirm the target`);
  const host = String(env.DB_HOST || '').trim();
  if (!LOCAL_HOSTS.includes(host)) throw new GuardError(`DB_HOST ${JSON.stringify(host)} is not local; only ${LOCAL_HOSTS.join(', ')} are allowed`);
  if (command === 'commit' || command === 'rollback') {
    if (!batch || !UUID.test(batch)) throw new GuardError(`${command} needs a batch public id (UUID)`);
    const name = command === 'commit' ? 'GEO_IMPORT_COMMIT_BATCH' : 'GEO_IMPORT_ROLLBACK_BATCH';
    if (env[name] !== batch) throw new GuardError(`set ${name}=${batch} to confirm the ${command}`);
  }
  return { database, host };
}

module.exports = { checkTarget, GuardError, ALLOWED_DATABASES, LOCAL_HOSTS };
