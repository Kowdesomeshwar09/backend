'use strict';

/**
 * M2 geography schema, gate G1 (written for review; NOT executed): `geo_review_items`.
 *
 * Purpose: records that need a human decision; never master data.
 * Source of truth: documentation/M2_IMPLEMENTATION_PROPOSAL.md revision 4 (§2.3, §8, §14).
 * Conventions (M1): BIGINT UNSIGNED ids, utf8mb4_unicode_ci, InnoDB, UTC,
 * all FKs ON DELETE RESTRICT ON UPDATE RESTRICT, names uq_/ix_/fk_/ck_.
 *
 * Resolving an item never edits master data directly (§8 rule 4).
 *
 * OPEN: resolved_by_user_id and resolved_at are both NULL. RESOLVED or DISMISSED: both are NOT NULL (ck_..._resolved_at and ck_..._resolver; the model validator mirrors them).
 *
 * MySQL DDL is not transactional: if any step after CREATE TABLE fails, up()
 * drops the half-built table so the migration can be fixed and run again.
 */
const TABLE = 'geo_review_items';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      TABLE,
      {
        id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true, allowNull: false },
        item_type: { type: Sequelize.STRING(60), allowNull: false, comment: 'e.g. GP_TWO_CANDIDATE_POINTS, GP_POINT_UNMATCHED' },
        severity: { type: Sequelize.ENUM('OPEN', 'INFO'), allowNull: false },
        entity_type: { type: Sequelize.ENUM('states', 'districts', 'revenue_divisions', 'mandals', 'revenue_villages', 'zilla_parishads', 'mandal_parishads', 'gram_panchayats', 'gram_panchayat_villages', 'urban_local_bodies', 'ulb_district_mappings', 'ulb_villages', 'ulb_wards', 'parliamentary_constituencies', 'assembly_constituencies', 'constituency_district_mappings', 'constituency_mandal_mappings', 'constituency_village_mappings'), allowNull: true },
        entity_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: true },
        source_file: { type: Sequelize.STRING(500), allowNull: true },
        source_row: { type: Sequelize.JSON, allowNull: true, comment: 'The full source row, unchanged' },
        recommended_resolution: { type: Sequelize.TEXT, allowNull: true },
        review_status: { type: Sequelize.ENUM('OPEN', 'RESOLVED', 'DISMISSED'), allowNull: false, defaultValue: 'OPEN' },
        resolution_note: { type: Sequelize.TEXT, allowNull: true },
        resolved_by_user_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: true },
        resolved_at: { type: Sequelize.DATE, allowNull: true },
        batch_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      },
      { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci', engine: 'InnoDB' },
    );

    try {
      // Unique keys and indexes (created before the FKs, so the FKs reuse them).
      await queryInterface.addIndex(TABLE, ['review_status', 'item_type'], { name: 'ix_geo_review_items_status_type' });

      // Foreign keys: RESTRICT both ways (proposal §5.3).
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_geo_review_items_resolved_by_user_id', fields: ['resolved_by_user_id'],
        references: { table: 'users', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_geo_review_items_batch_id', fields: ['batch_id'],
        references: { table: 'geo_import_batches', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });

      // CHECK constraints (enforced by MySQL 8.0.16+; development runs 8.0.44).
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_geo_review_items_entity_pair` CHECK ((entity_type IS NULL) = (entity_id IS NULL))");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_geo_review_items_resolved_at` CHECK ((review_status = 'OPEN') = (resolved_at IS NULL))");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_geo_review_items_resolver` CHECK ((review_status = 'OPEN') = (resolved_by_user_id IS NULL))");
    } catch (err) {
      await queryInterface.dropTable(TABLE);
      throw err;
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable(TABLE);
  },
};
