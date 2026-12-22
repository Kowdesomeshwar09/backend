'use strict';

/**
 * M2 geography schema, gate G1 (written for review; NOT executed): `geo_change_events`.
 *
 * Purpose: append-only history of geography changes (0 rows at first load).
 * Source of truth: documentation/M2_IMPLEMENTATION_PROPOSAL.md revision 4 (§2.3, §7.2, §14).
 * Conventions (M1): BIGINT UNSIGNED ids, utf8mb4_unicode_ci, InnoDB, UTC,
 * all FKs ON DELETE RESTRICT ON UPDATE RESTRICT, names uq_/ix_/fk_/ck_.
 *
 * Append-only: no updated_at. ATTRIBUTE_CHANGED is an addition (see M2_SCHEMA_REVIEW.md).
 *
 * MySQL DDL is not transactional: if any step after CREATE TABLE fails, up()
 * drops the half-built table so the migration can be fixed and run again.
 */
const TABLE = 'geo_change_events';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      TABLE,
      {
        id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true, allowNull: false },
        entity_type: { type: Sequelize.ENUM('states', 'districts', 'revenue_divisions', 'mandals', 'revenue_villages', 'zilla_parishads', 'mandal_parishads', 'gram_panchayats', 'gram_panchayat_villages', 'urban_local_bodies', 'ulb_district_mappings', 'ulb_villages', 'ulb_wards', 'parliamentary_constituencies', 'assembly_constituencies', 'constituency_district_mappings', 'constituency_mandal_mappings', 'constituency_village_mappings'), allowNull: false },
        entity_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false },
        change_type: { type: Sequelize.ENUM('CREATED', 'RENAMED', 'PARENT_CHANGED', 'ATTRIBUTE_CHANGED', 'ABOLISHED', 'MERGED', 'LINK_ADDED', 'LINK_ENDED'), allowNull: false },
        old_values: { type: Sequelize.JSON, allowNull: true },
        new_values: { type: Sequelize.JSON, allowNull: true },
        valid_from: { type: Sequelize.DATEONLY, allowNull: true },
        valid_basis: { type: Sequelize.STRING(255), allowNull: true },
        observed_on: { type: Sequelize.DATEONLY, allowNull: false },
        batch_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false },
        source_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      },
      { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci', engine: 'InnoDB' },
    );

    try {
      // Unique keys and indexes (created before the FKs, so the FKs reuse them).
      await queryInterface.addIndex(TABLE, ['entity_type', 'entity_id', 'observed_on'], { name: 'ix_geo_change_events_entity_observed' });

      // Foreign keys: RESTRICT both ways (proposal §5.3).
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_geo_change_events_batch_id', fields: ['batch_id'],
        references: { table: 'geo_import_batches', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_geo_change_events_source_id', fields: ['source_id'],
        references: { table: 'geo_sources', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });

      // CHECK constraints (enforced by MySQL 8.0.16+; development runs 8.0.44).
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_geo_change_events_has_values` CHECK (old_values IS NOT NULL OR new_values IS NOT NULL)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_geo_change_events_valid_basis` CHECK (valid_from IS NULL OR valid_basis IS NOT NULL)");
    } catch (err) {
      await queryInterface.dropTable(TABLE);
      throw err;
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable(TABLE);
  },
};
