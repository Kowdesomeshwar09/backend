'use strict';

/**
 * M2 geography schema, gate G1 (written for review; NOT executed): `mandals`.
 *
 * Purpose: 621 mandals (575 rural, 46 urban; D9).
 * Source of truth: documentation/M2_IMPLEMENTATION_PROPOSAL.md revision 4 (§2.3, §5.2, §14).
 * Conventions (M1): BIGINT UNSIGNED ids, utf8mb4_unicode_ci, InnoDB, UTC,
 * all FKs ON DELETE RESTRICT ON UPDATE RESTRICT, names uq_/ix_/fk_/ck_.
 *
 * MySQL DDL is not transactional: if any step after CREATE TABLE fails, up()
 * drops the half-built table so the migration can be fixed and run again.
 */
const TABLE = 'mandals';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      TABLE,
      {
        id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true, allowNull: false },
        public_id: { type: Sequelize.CHAR(36), allowNull: false, comment: 'UUID exposed by the API (D10)' },
        district_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false },
        revenue_division_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: true },
        revenue_division_link_status: { type: Sequelize.ENUM('VERIFIED', 'DERIVED', 'UNVERIFIED'), allowNull: true, comment: 'Trust of the mandal->revenue division link (UNVERIFIED, TGRAC only). Addition, see M2_SCHEMA_REVIEW.md' },
        lgd_code: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, comment: 'LGD sub-district code' },
        census_2011_code: { type: Sequelize.STRING(10), allowNull: true },
        mandal_type: { type: Sequelize.ENUM('RURAL', 'URBAN'), allowNull: false },
        tgrac_objectid: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true },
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
      await queryInterface.addIndex(TABLE, ['public_id'], { unique: true, name: 'uq_mandals_public_id' });
      await queryInterface.addIndex(TABLE, ['lgd_code'], { unique: true, name: 'uq_mandals_lgd_code' });
      await queryInterface.addIndex(TABLE, ['district_id', 'search_key'], { unique: true, name: 'uq_mandals_district_search_key' });
      await queryInterface.addIndex(TABLE, ['tgrac_objectid'], { unique: true, name: 'uq_mandals_tgrac_objectid' });
      await queryInterface.addIndex(TABLE, ['district_id', 'status', 'search_key'], { name: 'ix_mandals_district_status_search' });
      await queryInterface.addIndex(TABLE, ['status', 'verification_status'], { name: 'ix_mandals_status_verification' });

      // Foreign keys: RESTRICT both ways (proposal §5.3).
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_mandals_district_id', fields: ['district_id'],
        references: { table: 'districts', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_mandals_revenue_division_id', fields: ['revenue_division_id'],
        references: { table: 'revenue_divisions', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_mandals_source_id', fields: ['source_id'],
        references: { table: 'geo_sources', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_mandals_created_batch_id', fields: ['created_batch_id'],
        references: { table: 'geo_import_batches', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_mandals_updated_batch_id', fields: ['updated_batch_id'],
        references: { table: 'geo_import_batches', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });

      // CHECK constraints (enforced by MySQL 8.0.16+; development runs 8.0.44).
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_mandals_valid_range` CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_mandals_valid_basis` CHECK ((valid_from IS NULL AND valid_to IS NULL) OR valid_basis IS NOT NULL)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_mandals_seen_range` CHECK (last_seen_on >= first_seen_on)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_mandals_rd_link_status` CHECK ((revenue_division_id IS NULL) = (revenue_division_link_status IS NULL))");
    } catch (err) {
      await queryInterface.dropTable(TABLE);
      throw err;
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable(TABLE);
  },
};
