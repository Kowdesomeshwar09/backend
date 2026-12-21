'use strict';

/**
 * Process entry point: validates config, checks the database, starts HTTP,
 * and shuts down gracefully on SIGINT/SIGTERM.
 *
 * The API starts even if MySQL is unreachable so that /api/v1/health/ready can
 * report the problem; it logs a clear warning in that case.
 */
const config = require('./config/env');
const logger = require('./utils/logger');
const { sequelize } = require('./database');
const { createApp } = require('./app');

async function start() {
  try {
    await sequelize.authenticate({ logging: false });
    logger.info(`Database connection OK (${config.db.name})`);
  } catch (err) {
    logger.warn('Database is not reachable at startup; readiness check will report "down"', {
      reason: err.message,
    });
  }

  const app = createApp({ sequelize, logger });
  const server = app.listen(config.port, () => {
    logger.info(`${config.appName} listening on http://localhost:${config.port} (${config.env})`);
    if (config.swaggerEnabled) logger.info(`API docs: http://localhost:${config.port}/api/docs`);
  });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`${signal} received, shutting down`);
    server.close(async () => {
      await sequelize.close().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection', { reason: String(reason) });
});

start().catch((err) => {
  logger.error('Failed to start server', { message: err.message });
  process.exit(1);
});
