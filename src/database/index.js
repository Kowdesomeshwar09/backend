'use strict';

/**
 * Sequelize instance and model registry.
 *
 * Every file in ./models exports `(sequelize, DataTypes) => Model`.
 * Models are registered here and associations are wired once all are loaded.
 *
 * Schema changes are made ONLY through migrations (src/database/migrations);
 * `sequelize.sync()` is intentionally never called.
 */
const fs = require('fs');
const path = require('path');
const { Sequelize, DataTypes } = require('sequelize');
const dbConfig = require('../config/database');
const config = require('../config/env');
const logger = require('../utils/logger');

const settings = dbConfig[config.env];

const sequelize = new Sequelize(settings.database, settings.username, settings.password, {
  ...settings,
  logging: config.db.logging ? (sql) => logger.debug(sql) : false,
});

const models = {};
const modelsDir = path.join(__dirname, 'models');

for (const file of fs.readdirSync(modelsDir)) {
  if (!file.endsWith('.model.js')) continue;
  const model = require(path.join(modelsDir, file))(sequelize, DataTypes);
  models[model.name] = model;
}

for (const model of Object.values(models)) {
  if (typeof model.associate === 'function') model.associate(models);
}

module.exports = { sequelize, Sequelize, models };
