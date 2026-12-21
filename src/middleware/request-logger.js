'use strict';

const logger = require('../utils/logger');

/**
 * Logs one line per completed request: method, path (no query string, which
 * may contain tracking tokens later), status, duration and request ID.
 * Request bodies are deliberately never logged.
 */
function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'http';
    logger.log(level, `${req.method} ${req.path} ${res.statusCode}`, {
      durationMs: Math.round(durationMs * 10) / 10,
      requestId: res.locals.requestId,
    });
  });
  next();
}

module.exports = requestLogger;
