'use strict';

/**
 * Express application factory.
 *
 * Dependencies (database, logger) are injected so tests can build the app with
 * fakes and never need a running MySQL server.
 */
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const swaggerUi = require('swagger-ui-express');

const config = require('./config/env');
const requestId = require('./middleware/request-id');
const requestLogger = require('./middleware/request-logger');
const { notFoundHandler, errorHandler } = require('./middleware/error-handler');
const { createApiRouter } = require('./routes');
const openapi = require('./docs/openapi');

function createApp({ sequelize, logger, extraRoutes } = {}) {
  if (!sequelize || !logger) throw new Error('createApp requires { sequelize, logger }');

  const app = express();
  app.disable('x-powered-by');

  app.use(requestId);
  app.use(requestLogger);
  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        // Non-browser clients (curl, server-to-server) send no Origin header.
        if (!origin || config.corsOrigins.includes(origin)) return callback(null, true);
        return callback(new Error(`CORS: origin ${origin} not allowed`));
      },
      credentials: true,
      exposedHeaders: ['X-Request-Id'],
    }),
  );
  app.use(express.json({ limit: config.jsonBodyLimit }));
  app.use(express.urlencoded({ extended: false, limit: config.jsonBodyLimit }));

  if (config.swaggerEnabled) {
    app.get('/api/docs/openapi.json', (req, res) => res.json(openapi));
    app.use(
      '/api/docs',
      swaggerUi.serve,
      swaggerUi.setup(openapi, { customSiteTitle: 'BRS Telangana API Docs' }),
    );
  }

  app.use('/api/v1', createApiRouter({ sequelize, logger }));

  // Test-only hook for mounting fixture routes (never used in production code).
  if (typeof extraRoutes === 'function') extraRoutes(app);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
