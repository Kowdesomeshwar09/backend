'use strict';

/**
 * M2 geography schema, gate G1 (written for review; NOT executed): `geo_import_batches`.
 *
 * Purpose: one row per import run (dry-run, commit, rollback or failure).
 * Source of truth: documentation/M2_IMPLEMENTATION_PROPOSAL.md revision 4 (§2.3, §11).
 * Conventions (M1): BIGINT UNSIGNED ids, utf8mb4_unicode_ci, InnoDB, UTC,
 * all FKs ON DELETE RESTRICT ON UPDATE RESTRICT, names uq_/ix_/fk_/ck_.
 *
 * MySQL DDL is not transactional: if any step after CREATE TABLE fails, up()
 * drops the half-built table so the migration can be fixed and run again.
 */
const TABLE = 'geo_import_batches';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      TABLE,
      {
        id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true, allowNull: false },
        public_id: { type: Sequelize.CHAR(36), allowNull: false },
        label: { type: Sequelize.STRING(150), allowNull: false },
        snapshot_date: { type: Sequelize.DATEONLY, allowNull: false, comment: 'Date of the source snapshot (2026-12-21 at first load)' },
        mode: { type: Sequelize.ENUM('DRY_RUN', 'COMMITTED', 'ROLLED_BACK', 'FAILED'), allowNull: false },
        files: { type: Sequelize.JSON, allowNull: false, comment: 'Input files with their SHA-256' },
        counts: { type: Sequelize.JSON, allowNull: true },
        validation_report: { type: Sequelize.JSON, allowNull: true },
        backup_file: { type: Sequelize.STRING(500), allowNull: true, comment: 'mysqldump taken before commit, stored outside the repositories' },
        run_by: { type: Sequelize.STRING(100), allowNull: false, comment: 'Operator who ran the CLI command (free text; the CLI has no logged-in user)' },
        tool_version: { type: Sequelize.STRING(50), allowNull: false },
        started_at: { type: Sequelize.DATE, allowNull: false },
        finished_at: { type: Sequelize.DATE, allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      },
      { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci', engine: 'InnoDB' },
    );

    try {
      // Unique keys and indexes (created before the FKs, so the FKs reuse them).
      await queryInterface.addIndex(TABLE, ['public_id'], { unique: true, name: 'uq_geo_import_batches_public_id' });

      // CHECK constraints (enforced by MySQL 8.0.16+; development runs 8.0.44).
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_geo_import_batches_finished_after_start` CHECK (finished_at IS NULL OR finished_at >= started_at)");
    } catch (err) {
      await queryInterface.dropTable(TABLE);
      throw err;
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable(TABLE);
  },
};
