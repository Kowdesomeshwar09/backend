'use strict';

/**
 * Joi request-validation middleware.
 *
 * Usage in a route file:
 *
 *   const { validate } = require('../../middleware/validate');
 *   const schemas = require('./issue.validators');
 *   router.get('/', validate({ query: schemas.listQuery }), controller.list);
 *
 * Behaviour:
 * - Validates `params`, `query` and `body` (any subset).
 * - Collects all errors (abortEarly: false) and responds 400 VALIDATION_ERROR.
 * - Converts types (e.g. "5" -> 5) and strips unknown keys, so services only
 *   ever see whitelisted, typed input.
 * - Writes sanitised values to `req.validated.{params,query,body}`.
 *   (Express 5 makes `req.query` read-only, so we never overwrite it.)
 *   Controllers must read input from `req.validated`, not from the raw request.
 */
const AppError = require('../utils/app-error');

const SOURCES = ['params', 'query', 'body'];

const JOI_OPTIONS = {
  abortEarly: false,
  stripUnknown: true,
  convert: true,
  errors: { wrap: { label: false } },
};

function validate(schemas) {
  const unknown = Object.keys(schemas).filter((k) => !SOURCES.includes(k));
  if (unknown.length) {
    throw new Error(`validate(): unsupported source(s): ${unknown.join(', ')}`);
  }

  return function validateRequest(req, res, next) {
    const validated = {};
    const details = [];

    for (const source of SOURCES) {
      const schema = schemas[source];
      if (!schema) continue;

      const { value, error } = schema.validate(req[source] ?? {}, JOI_OPTIONS);
      if (error) {
        for (const d of error.details) {
          details.push({ location: source, field: d.path.join('.'), message: d.message, type: d.type });
        }
      } else {
        validated[source] = value;
      }
    }

    if (details.length) return next(AppError.validation(details));

    req.validated = { ...(req.validated || {}), ...validated };
    return next();
  };
}

module.exports = { validate };
