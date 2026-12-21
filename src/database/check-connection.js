'use strict';

/**
 * `npm run db:check` — verifies MySQL connectivity and character set without
 * printing credentials. Exit code 0 = OK, 1 = failure.
 */
const config = require('../config/env');
const { sequelize } = require('./index');

(async () => {
  try {
    await sequelize.authenticate({ logging: false });
    const [[row]] = await sequelize.query(
      'SELECT VERSION() AS version, @@character_set_database AS charset, @@collation_database AS collation',
    );
    const [tables] = await sequelize.query('SHOW TABLES');
    console.log('Database connection: OK');
    console.log(`  database : ${config.db.name}`);
    console.log(`  server   : MySQL ${row.version}`);
    console.log(`  charset  : ${row.charset} / ${row.collation}`);
    console.log(`  tables   : ${tables.length}`);
    process.exitCode = 0;
  } catch (err) {
    console.error('Database connection: FAILED');
    // Error codes (ER_ACCESS_DENIED_ERROR, ECONNREFUSED, ER_BAD_DB_ERROR) are safe to show.
    console.error(`  reason   : ${err.original?.code || err.name}`);
    process.exitCode = 1;
  } finally {
    await sequelize.close().catch(() => {});
  }
})();
