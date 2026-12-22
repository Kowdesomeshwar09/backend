'use strict';

/**
 * RevenueVillage: `revenue_villages` (11,450 LGD revenue villages).
 *
 * Mirrors migration create-revenue-villages exactly (M2 gate G1). The migration is the only
 * schema source: sync() is never called, so indexes and CHECKs live only there.
 * Proposal revision 4: §2.3, §5.2, §8, §14.
 *
 * No name key: 45 exact same-name pairs exist (§5.2).
 *
 * CANDIDATE boundaries get no polygon link until confirmed; the candidate is held in geo_review_items (§8).
 */
module.exports = (sequelize, DataTypes) => {
  const RevenueVillage = sequelize.define(
    'RevenueVillage',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      publicId: { type: DataTypes.UUID, allowNull: false, unique: true, defaultValue: DataTypes.UUIDV4 },
      mandalId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
      lgdCode: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, unique: true },
      lgdVersion: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: false },
      census2011Code: { type: DataTypes.STRING(10), allowNull: true, field: 'census_2011_code', unique: true },
      census2001Code: { type: DataTypes.STRING(20), allowNull: true, field: 'census_2001_code' },
      villageCategory: { type: DataTypes.ENUM('RURAL', 'URBAN', 'BOTH', 'UNMAPPED'), allowNull: false },
      inhabitation: { type: DataTypes.ENUM('INHABITED', 'UNINHABITED'), allowNull: false },
      boundaryStatus: { type: DataTypes.ENUM('MATCHED', 'CANDIDATE', 'NONE'), allowNull: false },
      tgracObjectid: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true, unique: true },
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
      tableName: 'revenue_villages',
      underscored: true,
      timestamps: true,
    },
  );

  RevenueVillage.associate = (models) => {
    RevenueVillage.belongsTo(models.Mandal, { as: 'mandal', foreignKey: 'mandalId' });
    RevenueVillage.belongsTo(models.GeoSource, { as: 'source', foreignKey: 'sourceId' });
    RevenueVillage.belongsTo(models.GeoImportBatch, { as: 'createdBatch', foreignKey: 'createdBatchId' });
    RevenueVillage.belongsTo(models.GeoImportBatch, { as: 'updatedBatch', foreignKey: 'updatedBatchId' });
    RevenueVillage.hasMany(models.GramPanchayatVillage, { as: 'gramPanchayatVillages', foreignKey: 'revenueVillageId' });
    RevenueVillage.hasMany(models.UlbVillage, { as: 'ulbVillages', foreignKey: 'revenueVillageId' });
    RevenueVillage.hasMany(models.ConstituencyVillageMapping, { as: 'constituencyVillageMappings', foreignKey: 'revenueVillageId' });
  };

  return RevenueVillage;
};
