'use strict';

/**
 * GeoSource: `geo_sources` (one row per source file (LGD, CEO, TGRAC snapshot)).
 *
 * Mirrors migration create-geo-sources exactly (M2 gate G1). The migration is the only
 * schema source: sync() is never called, so indexes and CHECKs live only there.
 * Proposal revision 4: §2.3 (revision 4: created_batch_id only).
 *
 * Rows are immutable: there is no updated_batch_id and no updated_at (revision 4). A changed file is registered as a new row.
 */
module.exports = (sequelize, DataTypes) => {
  const GeoSource = sequelize.define(
    'GeoSource',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      code: { type: DataTypes.STRING(80), allowNull: false, unique: true },
      publisher: { type: DataTypes.STRING(150), allowNull: false },
      title: { type: DataTypes.STRING(255), allowNull: false },
      url: { type: DataTypes.STRING(1000), allowNull: true },
      retrievedOn: { type: DataTypes.DATEONLY, allowNull: false },
      publishedOn: { type: DataTypes.DATEONLY, allowNull: true },
      rawPath: { type: DataTypes.STRING(500), allowNull: false },
      sha256: { type: DataTypes.CHAR(64), allowNull: false },
      rowCount: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
      createdBatchId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
    },
    {
      tableName: 'geo_sources',
      underscored: true,
      timestamps: true,
      updatedAt: false,
    },
  );

  GeoSource.associate = (models) => {
    GeoSource.belongsTo(models.GeoImportBatch, { as: 'createdBatch', foreignKey: 'createdBatchId' });
  };

  return GeoSource;
};
