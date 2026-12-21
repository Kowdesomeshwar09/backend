'use strict';

/**
 * Centralised 404 and error handling. Mount these LAST in app.js.
 *
 * Rules:
 * - Known operational errors (AppError) are returned with their status/code.
 * - Malformed JSON and oversized bodies become clear 400/413 responses.
 * - Anything else is a 500 with a generic message. Internal messages and stack
 *   traces are never sent to clients; they are logged with the request ID.
 */
const AppError = require('../utils/app-error');
const { buildErrorBody } = require('../utils/api-response');
const logger = require('../utils/logger');

function notFoundHandler(req, res, next) {
  next(AppError.notFound(`Route ${req.method} ${req.path} not found`));
}

function normalise(err) {
  if (err instanceof AppError) return err;

  // body-parser errors (express.json)
  if (err.type === 'entity.parse.failed') {
    return new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  }
  if (err.type === 'entity.too.large') {
    return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
  }
  if (err.message && err.message.startsWith('CORS:')) {
    return new AppError(403, 'CORS_NOT_ALLOWED', 'Origin not allowed');
  }

  return null;
}

// eslint-disable-next-line no-unused-vars -- Express identifies error handlers by arity (4 args).
function errorHandler(err, req, res, next) {
  const known = normalise(err);
  const requestId = res.locals.requestId;

  if (known) {
    if (known.statusCode >= 500) {
      logger.error(known.message, { code: known.code, requestId });
    }
    return res.status(known.statusCode).json(
      buildErrorBody(res, { code: known.code, message: known.message, details: known.details }),
    );
  }

  logger.error('Unhandled error', {
    requestId,
    name: err.name,
    message: err.message,
    stack: err.stack,
  });

  return res.status(500).json(
    buildErrorBody(res, {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred. Please quote the request ID when reporting this problem.',
    }),
  );
}

module.exports = { notFoundHandler, errorHandler };
