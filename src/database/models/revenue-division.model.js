'use strict';

/**
 * RevenueDivision: `revenue_divisions` (76 revenue divisions (UNVERIFIED, D7; internal only)).
 *
 * Mirrors migration create-revenue-divisions exactly (M2 gate G1). The migration is the only
 * schema source: sync() is never called, so indexes and CHECKs live only there.
 * Proposal revision 4: §2.3, D7.
 *
 * Every row is loaded with verification_status = UNVERIFIED (TGRAC only).
 */
module.exports = (sequelize, DataTypes) => {
  const RevenueDivision = sequelize.define(
    'RevenueDivision',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      publicId: { type: DataTypes.UUID, allowNull: false, unique: true, defaultValue: DataTypes.UUIDV4 },
      districtId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
      lgdCode: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true, unique: true },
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
      tableName: 'revenue_divisions',
      underscored: true,
      timestamps: true,
    },
  );

  RevenueDivision.associate = (models) => {
    RevenueDivision.belongsTo(models.District, { as: 'district', foreignKey: 'districtId' });
    RevenueDivision.belongsTo(models.GeoSource, { as: 'source', foreignKey: 'sourceId' });
    RevenueDivision.belongsTo(models.GeoImportBatch, { as: 'createdBatch', foreignKey: 'createdBatchId' });
    RevenueDivision.belongsTo(models.GeoImportBatch, { as: 'updatedBatch', foreignKey: 'updatedBatchId' });
    RevenueDivision.hasMany(models.Mandal, { as: 'mandals', foreignKey: 'revenueDivisionId' });
  };

  return RevenueDivision;
};
