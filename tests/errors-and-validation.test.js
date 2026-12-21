'use strict';

const Joi = require('joi');
const request = require('supertest');
const { buildApp } = require('./helpers');
const { validate } = require('../src/middleware/validate');
const { paginationQuery } = require('../src/validators/common.validators');
const AppError = require('../src/utils/app-error');
const { sendSuccess } = require('../src/utils/api-response');

// Fixture routes demonstrating the validation pattern. They exist only in tests.
function fixtures(app) {
  app.post(
    '/test/items',
    validate({
      body: Joi.object({
        title: Joi.string().trim().min(3).max(200).required(),
        language: Joi.string().valid('en', 'te').default('en'),
      }),
    }),
    (req, res) => sendSuccess(res, req.validated.body, { statusCode: 201 }),
  );
  app.get('/test/items', validate({ query: paginationQuery(['createdAt', 'title']) }), (req, res) =>
    sendSuccess(res, req.validated.query),
  );
  app.get('/test/forbidden', () => {
    throw AppError.forbidden();
  });
  app.get('/test/crash', async () => {
    throw new Error('SELECT * FROM secret_table failed: password=hunter2');
  });
}

const app = buildApp({ extraRoutes: fixtures });

describe('Joi validation middleware', () => {
  it('accepts valid input, trims strings, applies defaults and strips unknown fields', async () => {
    const res = await request(app)
      .post('/test/items')
      .send({ title: '  రహదారి మరమ్మతు  ', isAdmin: true });

    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ title: 'రహదారి మరమ్మతు', language: 'en' });
  });

  it('rejects invalid input with 400 VALIDATION_ERROR listing every problem', async () => {
    const res = await request(app).post('/test/items').send({ title: 'x', language: 'fr' });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const fields = res.body.error.details.map((d) => d.field).sort();
    expect(fields).toEqual(['language', 'title']);
    expect(res.body.error.details[0].location).toBe('body');
  });

  it('converts and bounds query parameters', async () => {
    const ok = await request(app).get('/test/items?page=2&pageSize=50&sortBy=title');
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual({ page: 2, pageSize: 50, sortBy: 'title', sortDir: 'desc' });

    const bad = await request(app).get('/test/items?pageSize=1000&sortBy=password');
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.map((d) => d.field).sort()).toEqual(['pageSize', 'sortBy']);
  });
});

describe('Centralised error handling', () => {
  it('returns a standard 404 for unknown routes', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: expect.any(String) },
      requestId: expect.any(String),
    });
  });

  it('returns 400 INVALID_JSON for malformed JSON bodies', async () => {
    const res = await request(app).post('/test/items').set('Content-Type', 'application/json').send('{"title":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('passes through operational AppErrors', async () => {
    const res = await request(app).get('/test/forbidden');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('hides internal error details from clients', async () => {
    const res = await request(app).get('/test/crash');
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    const raw = JSON.stringify(res.body);
    expect(raw).not.toMatch(/secret_table|hunter2|stack/i);
  });

  it('rejects browser requests from origins that are not allow-listed', async () => {
    const res = await request(app).get('/api/v1/health').set('Origin', 'https://evil.example');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CORS_NOT_ALLOWED');

    const allowed = await request(app).get('/api/v1/health').set('Origin', 'http://localhost:4200');
    expect(allowed.status).toBe(200);
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:4200');
  });
});

describe('API documentation', () => {
  it('serves the OpenAPI document and Swagger UI', async () => {
    const spec = await request(app).get('/api/docs/openapi.json');
    expect(spec.status).toBe(200);
    expect(spec.body.openapi).toMatch(/^3\./);
    expect(spec.body.paths['/health']).toBeDefined();

    const ui = await request(app).get('/api/docs/');
    expect(ui.status).toBe(200);
    expect(ui.text).toContain('swagger-ui');
  });
});
