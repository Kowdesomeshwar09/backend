'use strict';

/**
 * Structured application logger (Winston).
 * - Production: one JSON object per line (easy to ship to log tooling).
 * - Development: readable, colourised single lines.
 * - Test: silent unless LOG_LEVEL is explicitly set to debug.
 *
 * Never log passwords, OTPs, tokens or citizen personal data.
 */
const { createLogger, format, transports } = require('winston');
const config = require('../config/env');

const devFormat = format.combine(
  format.colorize(),
  format.timestamp({ format: 'HH:mm:ss' }),
  format.printf(({ timestamp, level, message, ...meta }) => {
    const rest = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
    return `${timestamp} ${level} ${message}${rest}`;
  }),
);

const prodFormat = format.combine(format.timestamp(), format.errors({ stack: true }), format.json());

const logger = createLogger({
  level: config.logLevel,
  format: config.isProduction ? prodFormat : devFormat,
  defaultMeta: config.isProduction ? { service: 'brs-api' } : undefined,
  silent: config.isTest && config.logLevel !== 'debug',
  transports: [new transports.Console()],
});

module.exports = logger;
