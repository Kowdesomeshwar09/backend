'use strict';

/**
 * Mandal: `mandals` (621 mandals (575 rural, 46 urban; D9)).
 *
 * Mirrors migration create-mandals exactly (M2 gate G1). The migration is the only
 * schema source: sync() is never called, so indexes and CHECKs live only there.
 * Proposal revision 4: §2.3, §5.2, §14.
 */
module.exports = (sequelize, DataTypes) => {
  const Mandal = sequelize.define(
    'Mandal',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      publicId: { type: DataTypes.UUID, allowNull: false, unique: true, defaultValue: DataTypes.UUIDV4 },
      districtId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
      revenueDivisionId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
      revenueDivisionLinkStatus: { type: DataTypes.ENUM('VERIFIED', 'DERIVED', 'UNVERIFIED'), allowNull: true },
      lgdCode: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, unique: true },
      census2011Code: { type: DataTypes.STRING(10), allowNull: true, field: 'census_2011_code' },
      mandalType: { type: DataTypes.ENUM('RURAL', 'URBAN'), allowNull: false },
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
      tableName: 'mandals',
      underscored: true,
      timestamps: true,
    },
  );

  Mandal.associate = (models) => {
    Mandal.belongsTo(models.District, { as: 'district', foreignKey: 'districtId' });
    Mandal.belongsTo(models.RevenueDivision, { as: 'revenueDivision', foreignKey: 'revenueDivisionId' });
    Mandal.belongsTo(models.GeoSource, { as: 'source', foreignKey: 'sourceId' });
    Mandal.belongsTo(models.GeoImportBatch, { as: 'createdBatch', foreignKey: 'createdBatchId' });
    Mandal.belongsTo(models.GeoImportBatch, { as: 'updatedBatch', foreignKey: 'updatedBatchId' });
    Mandal.hasMany(models.RevenueVillage, { as: 'revenueVillages', foreignKey: 'mandalId' });
    Mandal.hasMany(models.ConstituencyMandalMapping, { as: 'constituencyMandalMappings', foreignKey: 'mandalId' });
  };

  return Mandal;
};
