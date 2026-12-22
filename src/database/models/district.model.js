'use strict';

/**
 * District: `districts` (33 districts).
 *
 * Mirrors migration create-districts exactly (M2 gate G1). The migration is the only
 * schema source: sync() is never called, so indexes and CHECKs live only there.
 * Proposal revision 4: §2.3.
 */
module.exports = (sequelize, DataTypes) => {
  const District = sequelize.define(
    'District',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      publicId: { type: DataTypes.UUID, allowNull: false, unique: true, defaultValue: DataTypes.UUIDV4 },
      stateId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
      lgdCode: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, unique: true },
      census2011Code: { type: DataTypes.STRING(10), allowNull: true, field: 'census_2011_code' },
      ceoDistrictNo: { type: DataTypes.TINYINT.UNSIGNED, allowNull: false, unique: true },
      shortName: { type: DataTypes.STRING(20), allowNull: true },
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
      tableName: 'districts',
      underscored: true,
      timestamps: true,
    },
  );

  District.associate = (models) => {
    District.belongsTo(models.State, { as: 'state', foreignKey: 'stateId' });
    District.belongsTo(models.GeoSource, { as: 'source', foreignKey: 'sourceId' });
    District.belongsTo(models.GeoImportBatch, { as: 'createdBatch', foreignKey: 'createdBatchId' });
    District.belongsTo(models.GeoImportBatch, { as: 'updatedBatch', foreignKey: 'updatedBatchId' });
    District.hasMany(models.RevenueDivision, { as: 'revenueDivisions', foreignKey: 'districtId' });
    District.hasMany(models.Mandal, { as: 'mandals', foreignKey: 'districtId' });
    District.hasMany(models.ZillaParishad, { as: 'zillaParishads', foreignKey: 'districtId' });
    District.hasMany(models.UrbanLocalBody, { as: 'primaryUrbanLocalBodies', foreignKey: 'primaryDistrictId' });
    District.hasMany(models.UlbDistrictMapping, { as: 'ulbDistrictMappings', foreignKey: 'districtId' });
    District.hasMany(models.AssemblyConstituency, { as: 'administeredAssemblyConstituencies', foreignKey: 'ceoDistrictId' });
    District.hasMany(models.ConstituencyDistrictMapping, { as: 'constituencyDistrictMappings', foreignKey: 'districtId' });
  };

  return District;
};
