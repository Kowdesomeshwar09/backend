'use strict';

/**
 * OpenAPI 3.0 document. Add each module's paths here as the module is built,
 * together with its request/response schemas. Public and internal endpoints
 * get separate tags and separate response DTOs.
 */
const { version } = require('../../package.json');

const errorBody = {
  type: 'object',
  required: ['success', 'error', 'requestId'],
  properties: {
    success: { type: 'boolean', example: false },
    error: {
      type: 'object',
      required: ['code', 'message'],
      properties: {
        code: { type: 'string', example: 'VALIDATION_ERROR' },
        message: { type: 'string' },
        details: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              location: { type: 'string', enum: ['params', 'query', 'body'] },
              field: { type: 'string' },
              message: { type: 'string' },
              type: { type: 'string' },
            },
          },
        },
      },
    },
    requestId: { type: 'string', format: 'uuid' },
  },
};

const liveness = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['ok', 'degraded'] },
    service: { type: 'string', example: 'BRS Telangana API' },
    version: { type: 'string', example: version },
    environment: { type: 'string', enum: ['development', 'test', 'production'] },
    timestamp: { type: 'string', format: 'date-time' },
    uptimeSeconds: { type: 'integer' },
  },
};

const readiness = {
  allOf: [
    { $ref: '#/components/schemas/Liveness' },
    {
      type: 'object',
      properties: {
        checks: {
          type: 'object',
          properties: {
            database: {
              type: 'object',
              properties: {
                status: { type: 'string', enum: ['up', 'down'] },
                latencyMs: { type: 'integer' },
              },
            },
          },
        },
      },
    },
  ],
};

function envelope(ref) {
  return {
    type: 'object',
    properties: {
      success: { type: 'boolean', example: true },
      data: { $ref: ref },
      requestId: { type: 'string', format: 'uuid' },
    },
  };
}

module.exports = {
  openapi: '3.0.3',
  info: {
    title: 'BRS Telangana – Constituency & Public Issues Management API',
    version,
    description:
      'Internal and public API. M1 exposes only system endpoints. ' +
      'All responses use the standard envelope `{ success, data | error, requestId }`.',
  },
  servers: [{ url: '/api/v1' }],
  tags: [{ name: 'System', description: 'Health and readiness' }],
  paths: {
    '/health': {
      get: {
        tags: ['System'],
        summary: 'Liveness check',
        description: 'Returns 200 while the API process is running. Does not touch the database.',
        responses: {
          200: {
            description: 'API is running',
            content: { 'application/json': { schema: envelope('#/components/schemas/Liveness') } },
          },
        },
      },
    },
    '/health/ready': {
      get: {
        tags: ['System'],
        summary: 'Readiness check (includes database connectivity)',
        description: 'Returns 200 if the database is reachable, otherwise 503. Never returns credentials.',
        responses: {
          200: {
            description: 'Ready',
            content: { 'application/json': { schema: envelope('#/components/schemas/Readiness') } },
          },
          503: {
            description: 'Database unreachable',
            content: { 'application/json': { schema: envelope('#/components/schemas/Readiness') } },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      Liveness: liveness,
      Readiness: readiness,
      Error: errorBody,
    },
    responses: {
      NotFound: { description: 'Not found', content: { 'application/json': { schema: errorBody } } },
      ValidationError: {
        description: 'Validation failed',
        content: { 'application/json': { schema: errorBody } },
      },
    },
  },
};
