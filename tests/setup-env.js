'use strict';

// Unit tests never use real credentials or a real database.
// Values set here take precedence over backend/.env because dotenv does not
// override variables that already exist in process.env.
Object.assign(process.env, {
  NODE_ENV: 'test',
  DB_HOST: 'localhost',
  DB_PORT: '3306',
  DB_NAME: 'brs_test_placeholder',
  DB_USER: 'test_user',
  DB_PASSWORD: 'test_password_not_real',
  CORS_ORIGINS: 'http://localhost:4200,http://localhost:4300',
  SWAGGER_ENABLED: 'true',
  LOG_LEVEL: 'error',
});
