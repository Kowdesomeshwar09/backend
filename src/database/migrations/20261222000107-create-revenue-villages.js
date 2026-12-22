'use strict';

/**
 * M2 geography schema, gate G1 (written for review; NOT executed): `revenue_villages`.
 *
 * Purpose: 11,450 LGD revenue villages.
 * Source of truth: documentation/M2_IMPLEMENTATION_PROPOSAL.md revision 4 (§2.3, §5.2, §8, §14).
 * Conventions (M1): BIGINT UNSIGNED ids, utf8mb4_unicode_ci, InnoDB, UTC,
 * all FKs ON DELETE RESTRICT ON UPDATE RESTRICT, names uq_/ix_/fk_/ck_.
 *
 * No name key: 45 exact same-name pairs exist (§5.2).
 *
 * CANDIDATE boundaries get no polygon link until confirmed; the candidate is held in geo_review_items (§8).
 *
 * MySQL DDL is not transactional: if any step after CREATE TABLE fails, up()
 * drops the half-built table so the migration can be fixed and run again.
 */
const TABLE = 'revenue_villages';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      TABLE,
      {
        id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true, allowNull: false },
        public_id: { type: Sequelize.CHAR(36), allowNull: false, comment: 'UUID exposed by the API (D10)' },
        mandal_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false },
        lgd_code: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false },
        lgd_version: { type: Sequelize.SMALLINT.UNSIGNED, allowNull: false },
        census_2011_code: { type: Sequelize.STRING(10), allowNull: true, comment: 'Blank in the source is stored as NULL' },
        census_2001_code: { type: Sequelize.STRING(20), allowNull: true },
        village_category: { type: Sequelize.ENUM('RURAL', 'URBAN', 'BOTH', 'UNMAPPED'), allowNull: false, comment: 'LGD category: Rural, Urban, Both, Unmapped' },
        inhabitation: { type: Sequelize.ENUM('INHABITED', 'UNINHABITED'), allowNull: false, comment: 'LGD status: Inhabitant / Un-Inhabitant' },
        boundary_status: { type: Sequelize.ENUM('MATCHED', 'CANDIDATE', 'NONE'), allowNull: false },
        tgrac_objectid: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true, comment: 'TGRAC polygon; set only when boundary_status = MATCHED' },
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
      await queryInterface.addIndex(TABLE, ['public_id'], { unique: true, name: 'uq_revenue_villages_public_id' });
      await queryInterface.addIndex(TABLE, ['lgd_code'], { unique: true, name: 'uq_revenue_villages_lgd_code' });
      await queryInterface.addIndex(TABLE, ['census_2011_code'], { unique: true, name: 'uq_revenue_villages_census_2011_code' });
      await queryInterface.addIndex(TABLE, ['tgrac_objectid'], { unique: true, name: 'uq_revenue_villages_tgrac_objectid' });
      await queryInterface.addIndex(TABLE, ['mandal_id', 'status', 'search_key'], { name: 'ix_revenue_villages_mandal_status_search' });
      await queryInterface.addIndex(TABLE, ['search_key'], { name: 'ix_revenue_villages_search_key' });
      await queryInterface.addIndex(TABLE, ['name_te'], { name: 'ix_revenue_villages_name_te' });
      await queryInterface.addIndex(TABLE, ['status', 'verification_status'], { name: 'ix_revenue_villages_status_verification' });

      // Foreign keys: RESTRICT both ways (proposal §5.3).
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_revenue_villages_mandal_id', fields: ['mandal_id'],
        references: { table: 'mandals', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_revenue_villages_source_id', fields: ['source_id'],
        references: { table: 'geo_sources', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_revenue_villages_created_batch_id', fields: ['created_batch_id'],
        references: { table: 'geo_import_batches', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_revenue_villages_updated_batch_id', fields: ['updated_batch_id'],
        references: { table: 'geo_import_batches', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });

      // CHECK constraints (enforced by MySQL 8.0.16+; development runs 8.0.44).
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_revenue_villages_valid_range` CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_revenue_villages_valid_basis` CHECK ((valid_from IS NULL AND valid_to IS NULL) OR valid_basis IS NOT NULL)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_revenue_villages_seen_range` CHECK (last_seen_on >= first_seen_on)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_revenue_villages_boundary_link` CHECK ((boundary_status = 'MATCHED') = (tgrac_objectid IS NOT NULL))");
    } catch (err) {
      await queryInterface.dropTable(TABLE);
      throw err;
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable(TABLE);
  },
};
