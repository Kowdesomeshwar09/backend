'use strict';

const { Router } = require('express');
const { createHealthService } = require('./health.service');
const { createHealthController } = require('./health.controller');

function createHealthRouter({ sequelize, logger }) {
  const controller = createHealthController(createHealthService({ sequelize, logger }));
  const router = Router();

  router.get('/', controller.live);
  router.get('/ready', controller.ready);

  return router;
}

module.exports = { createHealthRouter };
