'use strict';

/**
 * M2 geography schema, gate G1 (written for review; NOT executed): `geo_name_aliases`.
 *
 * Purpose: alternative names (spelling variants, former names, "GHMC").
 * Source of truth: documentation/M2_IMPLEMENTATION_PROPOSAL.md revision 4 (§2.3, §5.2, §14, D2, D3).
 * Conventions (M1): BIGINT UNSIGNED ids, utf8mb4_unicode_ci, InnoDB, UTC,
 * all FKs ON DELETE RESTRICT ON UPDATE RESTRICT, names uq_/ix_/fk_/ck_.
 *
 * MySQL DDL is not transactional: if any step after CREATE TABLE fails, up()
 * drops the half-built table so the migration can be fixed and run again.
 */
const TABLE = 'geo_name_aliases';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      TABLE,
      {
        id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true, allowNull: false },
        entity_type: { type: Sequelize.ENUM('states', 'districts', 'revenue_divisions', 'mandals', 'revenue_villages', 'zilla_parishads', 'mandal_parishads', 'gram_panchayats', 'urban_local_bodies', 'ulb_wards', 'parliamentary_constituencies', 'assembly_constituencies'), allowNull: false, comment: 'Name of the master table the alias belongs to' },
        entity_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false, comment: 'id in that table (polymorphic: no DB FK; checked by §12.4)' },
        alias: { type: 'VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin', allowNull: false, comment: 'Exact text, binary collation: case-only variants (e.g. Wazeed/wazeed) are distinct' },
        alias_search_key: { type: Sequelize.STRING(255), allowNull: false },
        language: { type: Sequelize.ENUM('en', 'te'), allowNull: false },
        alias_kind: { type: Sequelize.ENUM('SPELLING_VARIANT', 'FORMER_NAME', 'ALTERNATE_NAME'), allowNull: false },
        verification_status: { type: Sequelize.ENUM('VERIFIED', 'DERIVED', 'UNVERIFIED'), allowNull: false },
        basis: { type: Sequelize.STRING(255), allowNull: false },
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
      await queryInterface.addIndex(TABLE, ['entity_type', 'entity_id', 'alias', 'language'], { unique: true, name: 'uq_geo_name_aliases_entity_alias_language' });
      await queryInterface.addIndex(TABLE, ['alias_search_key'], { name: 'ix_geo_name_aliases_alias_search_key' });

      // Foreign keys: RESTRICT both ways (proposal §5.3).
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_geo_name_aliases_source_id', fields: ['source_id'],
        references: { table: 'geo_sources', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_geo_name_aliases_created_batch_id', fields: ['created_batch_id'],
        references: { table: 'geo_import_batches', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
      await queryInterface.addConstraint(TABLE, {
        type: 'foreign key', name: 'fk_geo_name_aliases_updated_batch_id', fields: ['updated_batch_id'],
        references: { table: 'geo_import_batches', field: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      });
    } catch (err) {
      await queryInterface.dropTable(TABLE);
      throw err;
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable(TABLE);
  },
};
