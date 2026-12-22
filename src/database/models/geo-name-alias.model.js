'use strict';

/**
 * GeoNameAlias: `geo_name_aliases` (alternative names (spelling variants, former names, "GHMC")).
 *
 * Mirrors migration create-geo-name-aliases exactly (M2 gate G1). The migration is the only
 * schema source: sync() is never called, so indexes and CHECKs live only there.
 * Proposal revision 4: §2.3, §5.2, §14, D2, D3.
 */
module.exports = (sequelize, DataTypes) => {
  const GeoNameAlias = sequelize.define(
    'GeoNameAlias',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      entityType: { type: DataTypes.ENUM('states', 'districts', 'revenue_divisions', 'mandals', 'revenue_villages', 'zilla_parishads', 'mandal_parishads', 'gram_panchayats', 'urban_local_bodies', 'ulb_wards', 'parliamentary_constituencies', 'assembly_constituencies'), allowNull: false },
      entityId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
      alias: { type: DataTypes.STRING(255), allowNull: false },
      aliasSearchKey: { type: DataTypes.STRING(255), allowNull: false },
      language: { type: DataTypes.ENUM('en', 'te'), allowNull: false },
      aliasKind: { type: DataTypes.ENUM('SPELLING_VARIANT', 'FORMER_NAME', 'ALTERNATE_NAME'), allowNull: false },
      verificationStatus: { type: DataTypes.ENUM('VERIFIED', 'DERIVED', 'UNVERIFIED'), allowNull: false },
      basis: { type: DataTypes.STRING(255), allowNull: false },
      sourceId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
      createdBatchId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
      updatedBatchId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
    },
    {
      tableName: 'geo_name_aliases',
      underscored: true,
      timestamps: true,
    },
  );

  GeoNameAlias.associate = (models) => {
    GeoNameAlias.belongsTo(models.GeoSource, { as: 'source', foreignKey: 'sourceId' });
    GeoNameAlias.belongsTo(models.GeoImportBatch, { as: 'createdBatch', foreignKey: 'createdBatchId' });
    GeoNameAlias.belongsTo(models.GeoImportBatch, { as: 'updatedBatch', foreignKey: 'updatedBatchId' });
  };

  return GeoNameAlias;
};
