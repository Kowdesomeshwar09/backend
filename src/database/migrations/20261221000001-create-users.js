'use strict';

/**
 * M1 foundational schema: `users` (internal portal accounts only).
 *
 * Decisions (see documentation/DATABASE_DECISIONS.md):
 * - BIGINT UNSIGNED surrogate key for joins; UUID `public_id` for API exposure
 *   so sequential IDs are never part of a URL.
 * - utf8mb4 / utf8mb4_unicode_ci so Telugu names are stored correctly.
 * - `password_hash` nullable: an account can be created before a password is set
 *   (e.g. invitation flow in M3).
 * - Soft delete (`deleted_at`) to preserve history and audit attribution.
 * - Roles, permissions and geographic scope are added in M3, not here.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      'users',
      {
        id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true, allowNull: false },
        public_id: { type: Sequelize.CHAR(36), allowNull: false },
        username: { type: Sequelize.STRING(64), allowNull: false },
        email: { type: Sequelize.STRING(254), allowNull: true },
        mobile: { type: Sequelize.STRING(15), allowNull: true },
        full_name: { type: Sequelize.STRING(150), allowNull: false },
        password_hash: { type: Sequelize.STRING(255), allowNull: true },
        preferred_language: { type: Sequelize.ENUM('en', 'te'), allowNull: false, defaultValue: 'en' },
        status: {
          type: Sequelize.ENUM('ACTIVE', 'INACTIVE', 'LOCKED'),
          allowNull: false,
          defaultValue: 'ACTIVE',
        },
        last_login_at: { type: Sequelize.DATE, allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: {
          type: Sequelize.DATE,
          allowNull: false,
          defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
        },
        deleted_at: { type: Sequelize.DATE, allowNull: true },
      },
      { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci', engine: 'InnoDB' },
    );

    await queryInterface.addIndex('users', ['public_id'], { unique: true, name: 'uq_users_public_id' });
    await queryInterface.addIndex('users', ['username'], { unique: true, name: 'uq_users_username' });
    await queryInterface.addIndex('users', ['email'], { unique: true, name: 'uq_users_email' });
    await queryInterface.addIndex('users', ['mobile'], { name: 'ix_users_mobile' });
    await queryInterface.addIndex('users', ['status'], { name: 'ix_users_status' });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('users');
  },
};
