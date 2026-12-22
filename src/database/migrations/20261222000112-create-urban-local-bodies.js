'use strict';

/**
 * M2 geography schema, gate G1 (written for review; NOT executed): `urban_local_bodies`.
 *
 * Purpose: 161 ULBs.
 * Source of truth: documentation/M2_IMPLEMENTATION_PROPOSAL.md revision 4 (§2.3, D3, D4).
 * Conventions (M1): BIGINT UNSIGNED ids, utf8mb4_unicode_ci, InnoDB, UTC,
 * all FKs ON DELETE RESTRICT ON UPDATE RESTRICT, names uq_/ix_/fk_/ck_.
 *
 * Official name of LGD 251664 stays "Hyderabad"; "GHMC" is only an UNVERIFIED alias (D3).
 *
 * No census_2011_code column (your U9 decision): in the LGD ULB export the field "Census 2011 Code" equals "Localbody Type Code" in all 161 rows (4 = Municipal Corporation, 5 = Municipality), so it holds no Census 2011 code. The raw file is unchanged; ulb_type is taken from "Localbody Type Name" only.
 *
 * ULB <-> district is held in ulb_district_mappings (D4), the authoritative many-to-many relationship. primary_district_id is only a display default: it is filled solely when an official source names ONE district for the ULB, its provenance is primary_district_source_id, and the import checks that the same pair exists as a VERIFIED row in ulb_district_mappings. It is never used for access control or completeness.
 *
 * MySQL DDL is not transactional: if any step after CREATE TABLE fails, up()
 * drops the half-built table so the migration can be fixed and run again.
 */
const TABLE = 'urban_local_bodies';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      TABLE,
      {
        id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true, allowNull: false },
        public_id: { type: Sequelize.CHAR(36), allowNull: false, comment: 'UUID exposed by the API (D10)' },
        lgd_code: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false },
        lgd_version: { type: Sequelize.SMALLINT.UNSIGNED, allowNull: false },
        ulb_type: { type: Sequelize.ENUM('MUNICIPAL_CORPORATION', 'MUNICIPALITY'), allowNull: false },
        census_2001_code: { type: Sequelize.STRING(20), allowNull: true },
        primary_district_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: true, comment: 'Single district named by an official source (D4); otherwise NULL. Not authoritative: see ulb_district_mappings' },
        primary_district_source_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: true, comment: 'geo_sources row that names the primary district (U4); set together with primary_district_id' },
        name_en: { type: Sequelize.STRING(150), allowNull: false, comment: 'Official English name' },
        name_te: { type: Sequelize.STRING(150), allowNull: true, comment: 'Telugu name where a source gives it' },
        search_key: { type: Sequelize.STRING(150), allowNull: false, comment: 'name_en as upper-case letters only' },
        status: { type: Sequelize.ENUM('ACTIVE', 'INACTIVE'), allowNull: false, defaultValue: 'ACTIVE', comment: 'INACTIVE = abolished or merged; rows are never deleted' },
        verification_status: { type: Sequelize.ENUM('VERIFIED', 'DERIVED', 'UNVERIFIED', 'CONFLICT'), allowNull: false, comment: 'Trust level of the record (proposal §3). No default: the import must set it' },
        valid_from: { type: Sequelize.DATEONLY, allowNull: true, comment: 'Legal date, only from a G.O. or order. NULL at first load' },
        valid_to: { type: Sequelize.DATEONLY, allowNull: true, comment: 'Legal date, only from a G.O. or order' },
        valid_basis: { type: Sequelize.STRING(255), allowNull: true, comment: 'The G.O./order giving valid_from/valid_to' },
        first_seen_on: { type: Sequelize.DATEONLY, allowNull: false, comment: 'Observation date: first source snapshot containing the row' },
        last_seen_on: { type: Sequelize.DATEONLY, allowNull: false, comment: 'Observation date: latest source snapshot containing the row' },
        source_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false },
        created_batch_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false },
        updated_batch_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      },
      { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci', engine: 'InnoDB' },
    );

    try {
      // Unique keys and indexes (created before the FKs, so the FKs reuse them).
      await queryInterface.addIndex(TABLE, ['public_id'], { unique: true, name: 'uq_urban_local_bodies_public_id' });
      await queryInterface.addIndex(TABLE, ['lgd_code'], { unique: true, name: 'uq_urban_local_bodies_lgd_code' });
      await queryInterface.addIndex(TABLE, ['status', 'verification_status'], { name: 'ix_urban_local_bodies_status_verification' });

      // Foreign keys: RESTRICT both ways (proposal §5.3).
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_urban_local_bodies_primary_district_id', fields: ['primary_district_id'],
        references: { table: 'districts', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_urban_local_bodies_primary_district_source_id', fields: ['primary_district_source_id'],
        references: { table: 'geo_sources', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_urban_local_bodies_source_id', fields: ['source_id'],
        references: { table: 'geo_sources', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_urban_local_bodies_created_batch_id', fields: ['created_batch_id'],
        references: { table: 'geo_import_batches', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_urban_local_bodies_updated_batch_id', fields: ['updated_batch_id'],
        references: { table: 'geo_import_batches', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });

      // CHECK constraints (enforced by MySQL 8.0.16+; development runs 8.0.44).
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_urban_local_bodies_valid_range` CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_urban_local_bodies_valid_basis` CHECK ((valid_from IS NULL AND valid_to IS NULL) OR valid_basis IS NOT NULL)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_urban_local_bodies_seen_range` CHECK (last_seen_on >= first_seen_on)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_urban_local_bodies_primary_district_source` CHECK ((primary_district_id IS NULL) = (primary_district_source_id IS NULL))");
    } catch (err) {
      await queryInterface.dropTable(TABLE);
      throw err;
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable(TABLE);
  },
};
