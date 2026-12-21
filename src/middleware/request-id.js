'use strict';

const { randomUUID } = require('crypto');

// Accept a client/proxy-supplied ID only if it is a short, safe token.
const SAFE_ID = /^[A-Za-z0-9-]{8,64}$/;

/**
 * Assigns every request a correlation ID, exposes it as `res.locals.requestId`
 * and returns it in the `X-Request-Id` response header.
 */
function requestId(req, res, next) {
  const incoming = req.get('X-Request-Id');
  const id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  res.locals.requestId = id;
  res.set('X-Request-Id', id);
  next();
}

module.exports = requestId;
