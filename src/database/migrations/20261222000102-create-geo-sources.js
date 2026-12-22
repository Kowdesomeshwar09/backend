'use strict';

/**
 * M2 geography schema, gate G1 (written for review; NOT executed): `geo_sources`.
 *
 * Purpose: one row per source file (LGD, CEO, TGRAC snapshot).
 * Source of truth: documentation/M2_IMPLEMENTATION_PROPOSAL.md revision 4 (§2.3 (revision 4: created_batch_id only)).
 * Conventions (M1): BIGINT UNSIGNED ids, utf8mb4_unicode_ci, InnoDB, UTC,
 * all FKs ON DELETE RESTRICT ON UPDATE RESTRICT, names uq_/ix_/fk_/ck_.
 *
 * Rows are immutable: there is no updated_batch_id and no updated_at (revision 4). A changed file is registered as a new row.
 *
 * MySQL DDL is not transactional: if any step after CREATE TABLE fails, up()
 * drops the half-built table so the migration can be fixed and run again.
 */
const TABLE = 'geo_sources';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      TABLE,
      {
        id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true, allowNull: false },
        code: { type: Sequelize.STRING(80), allowNull: false },
        publisher: { type: Sequelize.STRING(150), allowNull: false },
        title: { type: Sequelize.STRING(255), allowNull: false },
        url: { type: Sequelize.STRING(1000), allowNull: true },
        retrieved_on: { type: Sequelize.DATEONLY, allowNull: false },
        published_on: { type: Sequelize.DATEONLY, allowNull: true },
        raw_path: { type: Sequelize.STRING(500), allowNull: false, comment: 'Path under database/master-data/m2-geography/raw' },
        sha256: { type: Sequelize.CHAR(64), allowNull: false },
        row_count: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true },
        created_batch_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      },
      { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci', engine: 'InnoDB' },
    );

    try {
      // Unique keys and indexes (created before the FKs, so the FKs reuse them).
      await queryInterface.addIndex(TABLE, ['code'], { unique: true, name: 'uq_geo_sources_code' });

      // Foreign keys: RESTRICT both ways (proposal §5.3).
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_geo_sources_created_batch_id', fields: ['created_batch_id'],
        references: { table: 'geo_import_batches', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });

      // CHECK constraints (enforced by MySQL 8.0.16+; development runs 8.0.44).
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_geo_sources_sha256_length` CHECK (CHAR_LENGTH(sha256) = 64)");
    } catch (err) {
      await queryInterface.dropTable(TABLE);
      throw err;
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable(TABLE);
  },
};
