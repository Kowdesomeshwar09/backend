'use strict';

/**
 * Health checks.
 * - liveness:  the process is running (no external dependencies).
 * - readiness: the process can serve traffic (database reachable).
 *
 * Responses never include hostnames, usernames, passwords or driver error text.
 */
const config = require('../../config/env');
const { version } = require('../../../package.json');

const startedAt = Date.now();

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function createHealthService({ sequelize, logger }) {
  function liveness() {
    return {
      status: 'ok',
      service: config.appName,
      version,
      environment: config.env,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    };
  }

  async function checkDatabase() {
    const start = Date.now();
    try {
      await withTimeout(sequelize.authenticate({ logging: false }), config.db.healthTimeoutMs);
      return { status: 'up', latencyMs: Date.now() - start };
    } catch (err) {
      // Log the real cause server-side only.
      logger.warn('Database readiness check failed', { reason: err.message });
      return { status: 'down', latencyMs: Date.now() - start };
    }
  }

  async function readiness() {
    const database = await checkDatabase();
    return {
      ...liveness(),
      status: database.status === 'up' ? 'ok' : 'degraded',
      checks: { database },
    };
  }

  return { liveness, readiness };
}

module.exports = { createHealthService };
