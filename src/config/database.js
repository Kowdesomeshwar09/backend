'use strict';

/**
 * Sequelize connection settings.
 *
 * Used by both the running application (src/database/index.js) and
 * sequelize-cli (see .sequelizerc), so migrations always target the same
 * database as the app for a given NODE_ENV.
 */
const config = require('./env');

const base = {
  username: config.db.user,
  password: config.db.password,
  database: config.db.name,
  host: config.db.host,
  port: config.db.port,
  dialect: 'mysql',
  // Telugu text requires full 4-byte UTF-8 support.
  dialectOptions: {
    charset: 'utf8mb4',
    // Store and return DATETIME values as UTC.
    dateStrings: false,
  },
  timezone: '+00:00',
  define: {
    charset: 'utf8mb4',
    collate: 'utf8mb4_unicode_ci',
    underscored: true,
    timestamps: true,
  },
  pool: {
    max: config.db.poolMax,
    min: 0,
    acquire: 30000,
    idle: 10000,
  },
  migrationStorageTableName: 'sequelize_meta',
  seederStorage: 'sequelize',
  seederStorageTableName: 'sequelize_data',
  logging: false,
};

// sequelize-cli selects a block by NODE_ENV. All environments read the same
// validated variables; the difference between environments lives in .env.
module.exports = {
  development: base,
  test: base,
  production: base,
};
