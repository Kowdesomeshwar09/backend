'use strict';

/**
 * M2 geography schema, gate G1 (written for review; NOT executed): `constituency_district_mappings`.
 *
 * Purpose: AC <-> district (171 DERIVED links).
 * Source of truth: documentation/M2_IMPLEMENTATION_PROPOSAL.md revision 4 (§2.3, §6).
 * Conventions (M1): BIGINT UNSIGNED ids, utf8mb4_unicode_ci, InnoDB, UTC,
 * all FKs ON DELETE RESTRICT ON UPDATE RESTRICT, names uq_/ix_/fk_/ck_.
 *
 * MySQL DDL is not transactional: if any step after CREATE TABLE fails, up()
 * drops the half-built table so the migration can be fixed and run again.
 */
const TABLE = 'constituency_district_mappings';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      TABLE,
      {
        id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true, allowNull: false },
        assembly_constituency_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false },
        district_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false },
        village_area_count: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true, comment: 'TGRAC village areas behind a DERIVED link; NULL for official rows' },
        verification_status: { type: Sequelize.ENUM('VERIFIED', 'DERIVED', 'UNVERIFIED'), allowNull: false, comment: 'Part of the unique key: VERIFIED and DERIVED rows for one pair coexist' },
        basis: { type: Sequelize.STRING(255), allowNull: false, comment: 'How the link was obtained, in words' },
        link_status: { type: Sequelize.ENUM('CURRENT', 'ENDED'), allowNull: false, defaultValue: 'CURRENT' },
        valid_from: { type: Sequelize.DATEONLY, allowNull: true },
        valid_to: { type: Sequelize.DATEONLY, allowNull: true },
        valid_basis: { type: Sequelize.STRING(255), allowNull: true },
        first_seen_on: { type: Sequelize.DATEONLY, allowNull: false },
        last_seen_on: { type: Sequelize.DATEONLY, allowNull: false },
        source_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false },
        created_batch_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false },
        updated_batch_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      },
      { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci', engine: 'InnoDB' },
    );

    try {
      // One CURRENT row per (pair, trust level); ENDED rows get NULL and never collide.
      await queryInterface.sequelize.query(
        "ALTER TABLE `" + TABLE + "` ADD COLUMN `is_current` TINYINT UNSIGNED " +
          "GENERATED ALWAYS AS (IF(`link_status` = 'CURRENT', 1, NULL)) STORED NULL AFTER `link_status`",
      );

      // Unique keys and indexes (created before the FKs, so the FKs reuse them).
      await queryInterface.addIndex(TABLE, ['assembly_constituency_id', 'district_id', 'verification_status', 'is_current'], { unique: true, name: 'uq_constituency_district_mappings_pair_trust_current' });
      await queryInterface.addIndex(TABLE, ['district_id', 'is_current'], { name: 'ix_constituency_district_mappings_district_current' });

      // Foreign keys: RESTRICT both ways (proposal §5.3).
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_constituency_district_mappings_assembly_constituency_id', fields: ['assembly_constituency_id'],
        references: { table: 'assembly_constituencies', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_constituency_district_mappings_district_id', fields: ['district_id'],
        references: { table: 'districts', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_constituency_district_mappings_source_id', fields: ['source_id'],
        references: { table: 'geo_sources', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_constituency_district_mappings_created_batch_id', fields: ['created_batch_id'],
        references: { table: 'geo_import_batches', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_constituency_district_mappings_updated_batch_id', fields: ['updated_batch_id'],
        references: { table: 'geo_import_batches', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });

      // CHECK constraints (enforced by MySQL 8.0.16+; development runs 8.0.44).
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_constituency_district_mappings_valid_range` CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_constituency_district_mappings_valid_basis` CHECK ((valid_from IS NULL AND valid_to IS NULL) OR valid_basis IS NOT NULL)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_constituency_district_mappings_seen_range` CHECK (last_seen_on >= first_seen_on)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_constituency_district_mappings_village_area_count` CHECK (village_area_count IS NULL OR village_area_count > 0)");
    } catch (err) {
      await queryInterface.dropTable(TABLE);
      throw err;
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable(TABLE);
  },
};
