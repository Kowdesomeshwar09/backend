'use strict';

const request = require('supertest');
const { buildApp } = require('./helpers');

describe('GET /api/v1/health (liveness)', () => {
  it('returns a predictable JSON envelope', async () => {
    const res = await request(buildApp()).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual({
      success: true,
      data: {
        status: 'ok',
        service: expect.any(String),
        version: expect.any(String),
        environment: 'test',
        timestamp: expect.any(String),
        uptimeSeconds: expect.any(Number),
      },
      requestId: expect.any(String),
    });
    expect(new Date(res.body.data.timestamp).toString()).not.toBe('Invalid Date');
  });

  it('echoes the request ID in the X-Request-Id header', async () => {
    const res = await request(buildApp()).get('/api/v1/health');
    expect(res.headers['x-request-id']).toBe(res.body.requestId);
  });

  it('accepts a safe client-supplied request ID and rejects unsafe ones', async () => {
    const app = buildApp();
    const ok = await request(app).get('/api/v1/health').set('X-Request-Id', 'abc-12345-xyz');
    expect(ok.body.requestId).toBe('abc-12345-xyz');

    const bad = await request(app).get('/api/v1/health').set('X-Request-Id', '<script>alert(1)</script>');
    expect(bad.body.requestId).not.toContain('<');
  });

  it('sets security headers and hides the framework', async () => {
    const res = await request(buildApp()).get('/api/v1/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('GET /api/v1/health/ready (readiness)', () => {
  it('returns 200 with database "up" when the database is reachable', async () => {
    const res = await request(buildApp({ up: true })).get('/api/v1/health/ready');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.checks.database).toEqual({ status: 'up', latencyMs: expect.any(Number) });
  });

  it('returns 503 with database "down" and leaks no connection details', async () => {
    const res = await request(buildApp({ up: false })).get('/api/v1/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.data.status).toBe('degraded');
    expect(res.body.data.checks.database.status).toBe('down');

    const raw = JSON.stringify(res.body);
    for (const secret of ['test_user', 'test_password_not_real', 'brs_test_placeholder', 'ECONNREFUSED', 'localhost']) {
      expect(raw).not.toContain(secret);
    }
  });
});
