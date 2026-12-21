'use strict';

const { sendSuccess } = require('../../utils/api-response');

/** Thin controller: HTTP in/out only; logic lives in the service. */
function createHealthController(healthService) {
  return {
    live(req, res) {
      return sendSuccess(res, healthService.liveness());
    },

    async ready(req, res) {
      const result = await healthService.readiness();
      return sendSuccess(res, result, { statusCode: result.status === 'ok' ? 200 : 503 });
    },
  };
}

module.exports = { createHealthController };
