'use strict';

/**
 * M2 geography schema, gate G1 (written for review; NOT executed): `gram_panchayats`.
 *
 * Purpose: 12,760 Gram Panchayats.
 * Source of truth: documentation/M2_IMPLEMENTATION_PROPOSAL.md revision 4 (§2.3, §2.5 (D6), §14).
 * Conventions (M1): BIGINT UNSIGNED ids, utf8mb4_unicode_ci, InnoDB, UTC,
 * all FKs ON DELETE RESTRICT ON UPDATE RESTRICT, names uq_/ix_/fk_/ck_.
 *
 * Coordinates are set on 7,111 GPs only (uniquely matched TGRAC candidate points, DERIVED). The 4 GPs with two candidate points and the 5,645 unmatched GPs keep all hq_* columns NULL (5,649 in total).
 *
 * GP -> mandal is not stored; it is obtained through the GP villages (§3).
 *
 * Coordinate bounds (latitude 15.5-20.5, longitude 77.0-81.5) are enforced by import validation, not by a CHECK (your V7 decision): out-of-range or non-numeric points are never imported and go to geo_review_items.
 *
 * MySQL DDL is not transactional: if any step after CREATE TABLE fails, up()
 * drops the half-built table so the migration can be fixed and run again.
 */
const TABLE = 'gram_panchayats';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      TABLE,
      {
        id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true, allowNull: false },
        public_id: { type: Sequelize.CHAR(36), allowNull: false, comment: 'UUID exposed by the API (D10)' },
        mandal_parishad_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false },
        lgd_code: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false },
        lgd_version: { type: Sequelize.SMALLINT.UNSIGNED, allowNull: false },
        hq_latitude: { type: Sequelize.DECIMAL(16, 13), allowNull: true, comment: 'Candidate HQ point; stores the source value exactly (13 decimals)' },
        hq_longitude: { type: Sequelize.DECIMAL(16, 13), allowNull: true },
        hq_location_source: { type: Sequelize.STRING(30), allowNull: true, comment: '\'TGRAC\' for the 7,111 uniquely matched candidate points' },
        hq_location_status: { type: Sequelize.ENUM('VERIFIED', 'DERIVED', 'UNVERIFIED'), allowNull: true, comment: 'DERIVED for TGRAC candidate points. Addition, see M2_SCHEMA_REVIEW.md' },
        hq_tgrac_objectid: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true, comment: 'OBJECTID of the TGRAC point used' },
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
      await queryInterface.addIndex(TABLE, ['public_id'], { unique: true, name: 'uq_gram_panchayats_public_id' });
      await queryInterface.addIndex(TABLE, ['lgd_code'], { unique: true, name: 'uq_gram_panchayats_lgd_code' });
      await queryInterface.addIndex(TABLE, ['hq_tgrac_objectid'], { unique: true, name: 'uq_gram_panchayats_hq_tgrac_objectid' });
      await queryInterface.addIndex(TABLE, ['mandal_parishad_id', 'search_key'], { name: 'ix_gram_panchayats_mp_search' });
      await queryInterface.addIndex(TABLE, ['search_key'], { name: 'ix_gram_panchayats_search_key' });
      await queryInterface.addIndex(TABLE, ['status', 'verification_status'], { name: 'ix_gram_panchayats_status_verification' });

      // Foreign keys: RESTRICT both ways (proposal §5.3).
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_gram_panchayats_mandal_parishad_id', fields: ['mandal_parishad_id'],
        references: { table: 'mandal_parishads', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_gram_panchayats_source_id', fields: ['source_id'],
        references: { table: 'geo_sources', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_gram_panchayats_created_batch_id', fields: ['created_batch_id'],
        references: { table: 'geo_import_batches', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_gram_panchayats_updated_batch_id', fields: ['updated_batch_id'],
        references: { table: 'geo_import_batches', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });

      // CHECK constraints (enforced by MySQL 8.0.16+; development runs 8.0.44).
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_gram_panchayats_valid_range` CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_gram_panchayats_valid_basis` CHECK ((valid_from IS NULL AND valid_to IS NULL) OR valid_basis IS NOT NULL)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_gram_panchayats_seen_range` CHECK (last_seen_on >= first_seen_on)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_gram_panchayats_hq_all_or_none` CHECK ((hq_latitude IS NULL) = (hq_longitude IS NULL) AND (hq_latitude IS NULL) = (hq_location_source IS NULL) AND (hq_latitude IS NULL) = (hq_location_status IS NULL))");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_gram_panchayats_hq_tgrac_objectid` CHECK ((hq_tgrac_objectid IS NOT NULL) = (hq_location_source <=> 'TGRAC'))");
    } catch (err) {
      await queryInterface.dropTable(TABLE);
      throw err;
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable(TABLE);
  },
};
