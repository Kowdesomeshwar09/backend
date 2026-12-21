'use strict';

/**
 * Standard API response envelope.
 *
 * Success:
 *   { "success": true,  "data": <payload>, "meta": { ... }?, "requestId": "<uuid>" }
 * Error:
 *   { "success": false, "error": { "code": "NOT_FOUND", "message": "...", "details": [...]? },
 *     "requestId": "<uuid>" }
 *
 * `meta` is reserved for pagination and similar list information.
 * `requestId` matches the X-Request-Id response header so support staff can
 * correlate a user's report with server logs.
 */

function sendSuccess(res, data, { statusCode = 200, meta } = {}) {
  const body = { success: true, data };
  if (meta !== undefined) body.meta = meta;
  body.requestId = res.locals.requestId;
  return res.status(statusCode).json(body);
}

function buildErrorBody(res, { code, message, details }) {
  const error = { code, message };
  if (details !== undefined) error.details = details;
  return { success: false, error, requestId: res.locals.requestId };
}

module.exports = { sendSuccess, buildErrorBody };
