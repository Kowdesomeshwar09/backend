'use strict';

/**
 * Environment configuration.
 *
 * Loads `.env` (if present) and validates every variable the API needs with Joi.
 * The process fails fast on startup if configuration is invalid, instead of
 * failing later with a confusing runtime error.
 *
 * Secrets are never logged. Only validated, typed values are exported.
 */
const path = require('path');
const Joi = require('joi');

require('dotenv').config({ path: path.resolve(__dirname, '../../.env'), quiet: true });

const schema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().port().default(3000),
  APP_NAME: Joi.string().default('BRS Telangana API'),

  // Comma-separated list of allowed browser origins (admin + public frontends).
  CORS_ORIGINS: Joi.string().allow('').default('http://localhost:4200,http://localhost:4300'),

  // Maximum JSON body size accepted by the API.
  JSON_BODY_LIMIT: Joi.string().default('1mb'),

  LOG_LEVEL: Joi.string().valid('error', 'warn', 'info', 'http', 'debug').default('info'),

  // Swagger UI is useful in development; it should normally be disabled on a public server.
  SWAGGER_ENABLED: Joi.boolean().truthy('true').falsy('false').default(true),

  DB_HOST: Joi.string().hostname().required(),
  DB_PORT: Joi.number().port().default(3306),
  DB_NAME: Joi.string()
    .pattern(/^[A-Za-z0-9_]+$/)
    .required()
    .messages({ 'string.pattern.base': 'DB_NAME may contain only letters, digits and underscores' }),
  DB_USER: Joi.string().required(),
  DB_PASSWORD: Joi.string().allow('').required(),
  DB_POOL_MAX: Joi.number().integer().min(1).max(100).default(10),
  DB_LOGGING: Joi.boolean().truthy('true').falsy('false').default(false),
  // Readiness check gives up after this many milliseconds.
  DB_HEALTH_TIMEOUT_MS: Joi.number().integer().min(100).max(30000).default(3000),
}).unknown(true);

/**
 * Validate an environment object and return a typed config.
 * Exported separately so it can be unit-tested without touching process.env.
 */
function buildConfig(source) {
  const { value, error } = schema.validate(source, { abortEarly: false, convert: true });
  if (error) {
    const details = error.details.map((d) => d.message).join('; ');
    const err = new Error(`Invalid environment configuration: ${details}`);
    err.code = 'INVALID_ENV';
    throw err;
  }

  return Object.freeze({
    env: value.NODE_ENV,
    isProduction: value.NODE_ENV === 'production',
    isTest: value.NODE_ENV === 'test',
    port: value.PORT,
    appName: value.APP_NAME,
    corsOrigins: value.CORS_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    jsonBodyLimit: value.JSON_BODY_LIMIT,
    logLevel: value.LOG_LEVEL,
    swaggerEnabled: value.SWAGGER_ENABLED,
    db: Object.freeze({
      host: value.DB_HOST,
      port: value.DB_PORT,
      name: value.DB_NAME,
      user: value.DB_USER,
      password: value.DB_PASSWORD,
      poolMax: value.DB_POOL_MAX,
      logging: value.DB_LOGGING,
      healthTimeoutMs: value.DB_HEALTH_TIMEOUT_MS,
    }),
  });
}

module.exports = Object.freeze({ ...buildConfig(process.env), buildConfig });
