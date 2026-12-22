'use strict';

/**
 * GramPanchayat: `gram_panchayats` (12,760 Gram Panchayats).
 *
 * Mirrors migration create-gram-panchayats exactly (M2 gate G1). The migration is the only
 * schema source: sync() is never called, so indexes and CHECKs live only there.
 * Proposal revision 4: §2.3, §2.5 (D6), §14.
 *
 * Coordinates are set on 7,111 GPs only (uniquely matched TGRAC candidate points, DERIVED). The 4 GPs with two candidate points and the 5,645 unmatched GPs keep all hq_* columns NULL (5,649 in total).
 *
 * GP -> mandal is not stored; it is obtained through the GP villages (§3).
 *
 * Coordinate bounds (latitude 15.5-20.5, longitude 77.0-81.5) are enforced by import validation, not by a CHECK (your V7 decision): out-of-range or non-numeric points are never imported and go to geo_review_items.
 */
module.exports = (sequelize, DataTypes) => {
  const GramPanchayat = sequelize.define(
    'GramPanchayat',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      publicId: { type: DataTypes.UUID, allowNull: false, unique: true, defaultValue: DataTypes.UUIDV4 },
      mandalParishadId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
      lgdCode: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, unique: true },
      lgdVersion: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: false },
      hqLatitude: { type: DataTypes.DECIMAL(16, 13), allowNull: true },
      hqLongitude: { type: DataTypes.DECIMAL(16, 13), allowNull: true },
      hqLocationSource: { type: DataTypes.STRING(30), allowNull: true },
      hqLocationStatus: { type: DataTypes.ENUM('VERIFIED', 'DERIVED', 'UNVERIFIED'), allowNull: true },
      hqTgracObjectid: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true, unique: true },
      nameEn: { type: DataTypes.STRING(150), allowNull: false },
      nameTe: { type: DataTypes.STRING(150), allowNull: true },
      searchKey: { type: DataTypes.STRING(150), allowNull: false },
      status: { type: DataTypes.ENUM('ACTIVE', 'INACTIVE'), allowNull: false, defaultValue: 'ACTIVE' },
      verificationStatus: { type: DataTypes.ENUM('VERIFIED', 'DERIVED', 'UNVERIFIED', 'CONFLICT'), allowNull: false },
      validFrom: { type: DataTypes.DATEONLY, allowNull: true },
      validTo: { type: DataTypes.DATEONLY, allowNull: true },
      validBasis: { type: DataTypes.STRING(255), allowNull: true },
      firstSeenOn: { type: DataTypes.DATEONLY, allowNull: false },
      lastSeenOn: { type: DataTypes.DATEONLY, allowNull: false },
      sourceId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
      createdBatchId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
      updatedBatchId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
    },
    {
      tableName: 'gram_panchayats',
      underscored: true,
      timestamps: true,
    },
  );

  GramPanchayat.associate = (models) => {
    GramPanchayat.belongsTo(models.MandalParishad, { as: 'mandalParishad', foreignKey: 'mandalParishadId' });
    GramPanchayat.belongsTo(models.GeoSource, { as: 'source', foreignKey: 'sourceId' });
    GramPanchayat.belongsTo(models.GeoImportBatch, { as: 'createdBatch', foreignKey: 'createdBatchId' });
    GramPanchayat.belongsTo(models.GeoImportBatch, { as: 'updatedBatch', foreignKey: 'updatedBatchId' });
    GramPanchayat.hasMany(models.GramPanchayatVillage, { as: 'gramPanchayatVillages', foreignKey: 'gramPanchayatId' });
  };

  return GramPanchayat;
};
