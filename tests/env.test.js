'use strict';

const { buildConfig } = require('../src/config/env');

const valid = {
  NODE_ENV: 'production',
  DB_HOST: 'db.internal',
  DB_NAME: 'brs',
  DB_USER: 'brs_app',
  DB_PASSWORD: 'x',
};

describe('environment validation', () => {
  it('builds a typed config with defaults', () => {
    const cfg = buildConfig(valid);
    expect(cfg.isProduction).toBe(true);
    expect(cfg.port).toBe(3000);
    expect(cfg.db.port).toBe(3306);
    expect(cfg.corsOrigins).toEqual(['http://localhost:4200', 'http://localhost:4300']);
    expect(Object.isFrozen(cfg)).toBe(true);
  });

  it('fails fast listing every missing required variable', () => {
    expect(() => buildConfig({ NODE_ENV: 'development' })).toThrow(/DB_HOST.*DB_NAME.*DB_USER.*DB_PASSWORD/s);
  });

  it('rejects unsafe database names and invalid ports', () => {
    expect(() => buildConfig({ ...valid, DB_NAME: 'brs; DROP DATABASE x' })).toThrow(/DB_NAME/);
    expect(() => buildConfig({ ...valid, PORT: '99999' })).toThrow(/PORT/);
  });

  it('does not include secret values in validation error messages', () => {
    try {
      buildConfig({ ...valid, DB_PASSWORD: 'super-secret-pw', PORT: 'abc' });
      throw new Error('expected failure');
    } catch (err) {
      expect(err.message).not.toContain('super-secret-pw');
    }
  });
});
