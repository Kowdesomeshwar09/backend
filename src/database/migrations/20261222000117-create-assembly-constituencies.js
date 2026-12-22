'use strict';

/**
 * M2 geography schema, gate G1 (written for review; NOT executed): `assembly_constituencies`.
 *
 * Purpose: 119 ACs (CEO 2025 names, D2).
 * Source of truth: documentation/M2_IMPLEMENTATION_PROPOSAL.md revision 4 (§2.3, D2).
 * Conventions (M1): BIGINT UNSIGNED ids, utf8mb4_unicode_ci, InnoDB, UTC,
 * all FKs ON DELETE RESTRICT ON UPDATE RESTRICT, names uq_/ix_/fk_/ck_.
 *
 * name_te stays NULL: no source (§2.3).
 *
 * MySQL DDL is not transactional: if any step after CREATE TABLE fails, up()
 * drops the half-built table so the migration can be fixed and run again.
 */
const TABLE = 'assembly_constituencies';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      TABLE,
      {
        id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true, allowNull: false },
        public_id: { type: Sequelize.CHAR(36), allowNull: false, comment: 'UUID exposed by the API (D10)' },
        ac_no: { type: Sequelize.SMALLINT.UNSIGNED, allowNull: false },
        reservation: { type: Sequelize.ENUM('GEN', 'SC', 'ST'), allowNull: false },
        parliamentary_constituency_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false },
        ceo_district_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false, comment: 'District that administers the AC (CEO electors summary; VERIFIED)' },
        delimitation_order: { type: Sequelize.STRING(255), allowNull: true },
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
      await queryInterface.addIndex(TABLE, ['public_id'], { unique: true, name: 'uq_assembly_constituencies_public_id' });
      await queryInterface.addIndex(TABLE, ['ac_no'], { unique: true, name: 'uq_assembly_constituencies_ac_no' });
      await queryInterface.addIndex(TABLE, ['status', 'verification_status'], { name: 'ix_assembly_constituencies_status_verification' });

      // Foreign keys: RESTRICT both ways (proposal §5.3).
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_assembly_constituencies_parliamentary_constituency_id', fields: ['parliamentary_constituency_id'],
        references: { table: 'parliamentary_constituencies', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_assembly_constituencies_ceo_district_id', fields: ['ceo_district_id'],
        references: { table: 'districts', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_assembly_constituencies_source_id', fields: ['source_id'],
        references: { table: 'geo_sources', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_assembly_constituencies_created_batch_id', fields: ['created_batch_id'],
        references: { table: 'geo_import_batches', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_assembly_constituencies_updated_batch_id', fields: ['updated_batch_id'],
        references: { table: 'geo_import_batches', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });

      // CHECK constraints (enforced by MySQL 8.0.16+; development runs 8.0.44).
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_assembly_constituencies_valid_range` CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_assembly_constituencies_valid_basis` CHECK ((valid_from IS NULL AND valid_to IS NULL) OR valid_basis IS NOT NULL)");
      await queryInterface.sequelize.query("ALTER TABLE `" + TABLE + "` ADD CONSTRAINT `ck_assembly_constituencies_seen_range` CHECK (last_seen_on >= first_seen_on)");
    } catch (err) {
      await queryInterface.dropTable(TABLE);
      throw err;
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable(TABLE);
  },
};
