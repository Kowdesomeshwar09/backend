'use strict';

/**
 * API v1 route registry. Each module contributes one router.
 * Later milestones add: /auth (M3), /geography (M2), /leaders and /mlas (M4),
 * /public (M5), /issues (M6), /dashboard (M7).
 */
const { Router } = require('express');
const { createHealthRouter } = require('../modules/health/health.routes');

function createApiRouter(deps) {
  const router = Router();
  router.use('/health', createHealthRouter(deps));
  return router;
}

module.exports = { createApiRouter };
