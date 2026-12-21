'use strict';

/**
 * Reusable Joi building blocks shared by module validators.
 * Module-specific schemas live next to their module, e.g.
 * src/modules/issues/issue.validators.js (M6).
 */
const Joi = require('joi');

/** Public identifier exposed in URLs (never the numeric DB id). */
const publicId = Joi.string().guid({ version: ['uuidv4'] });

/** Standard list query: ?page=1&pageSize=20&sortBy=createdAt&sortDir=desc */
function paginationQuery(allowedSortFields = ['createdAt']) {
  return Joi.object({
    page: Joi.number().integer().min(1).default(1),
    pageSize: Joi.number().integer().min(1).max(100).default(20),
    sortBy: Joi.string()
      .valid(...allowedSortFields)
      .default(allowedSortFields[0]),
    sortDir: Joi.string().valid('asc', 'desc').default('desc'),
  });
}

const language = Joi.string().valid('en', 'te');

module.exports = { publicId, paginationQuery, language };
