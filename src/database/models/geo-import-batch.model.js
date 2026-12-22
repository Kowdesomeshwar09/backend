'use strict';

/**
 * GeoImportBatch: `geo_import_batches` (one row per import run (dry-run, commit, rollback or failure)).
 *
 * Mirrors migration create-geo-import-batches exactly (M2 gate G1). The migration is the only
 * schema source: sync() is never called, so indexes and CHECKs live only there.
 * Proposal revision 4: §2.3, §11.
 */
module.exports = (sequelize, DataTypes) => {
  const GeoImportBatch = sequelize.define(
    'GeoImportBatch',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      publicId: { type: DataTypes.UUID, allowNull: false, unique: true, defaultValue: DataTypes.UUIDV4 },
      label: { type: DataTypes.STRING(150), allowNull: false },
      snapshotDate: { type: DataTypes.DATEONLY, allowNull: false },
      mode: { type: DataTypes.ENUM('DRY_RUN', 'COMMITTED', 'ROLLED_BACK', 'FAILED'), allowNull: false },
      files: { type: DataTypes.JSON, allowNull: false },
      counts: { type: DataTypes.JSON, allowNull: true },
      validationReport: { type: DataTypes.JSON, allowNull: true },
      backupFile: { type: DataTypes.STRING(500), allowNull: true },
      runBy: { type: DataTypes.STRING(100), allowNull: false },
      toolVersion: { type: DataTypes.STRING(50), allowNull: false },
      startedAt: { type: DataTypes.DATE, allowNull: false },
      finishedAt: { type: DataTypes.DATE, allowNull: true },
    },
    {
      tableName: 'geo_import_batches',
      underscored: true,
      timestamps: true,
    },
  );

  GeoImportBatch.associate = (models) => {
    GeoImportBatch.hasMany(models.GeoReviewItem, { as: 'reviewItems', foreignKey: 'batchId' });
    GeoImportBatch.hasMany(models.GeoChangeEvent, { as: 'changeEvents', foreignKey: 'batchId' });
  };

  return GeoImportBatch;
};
