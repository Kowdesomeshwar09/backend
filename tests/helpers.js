'use strict';

const { createApp } = require('../src/app');

const silentLogger = {
  log() {},
  info() {},
  warn() {},
  error() {},
  debug() {},
  http() {},
};

/** Fake Sequelize exposing only what the health check uses. */
function fakeSequelize({ up = true } = {}) {
  return {
    authenticate: jest.fn(() => (up ? Promise.resolve() : Promise.reject(new Error('connect ECONNREFUSED')))),
  };
}

function buildApp(options = {}) {
  return createApp({ sequelize: fakeSequelize(options), logger: silentLogger, extraRoutes: options.extraRoutes });
}

module.exports = { buildApp, fakeSequelize, silentLogger };
