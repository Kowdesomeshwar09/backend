'use strict';

/**
 * AssemblyConstituency: `assembly_constituencies` (119 ACs (CEO 2025 names, D2)).
 *
 * Mirrors migration create-assembly-constituencies exactly (M2 gate G1). The migration is the only
 * schema source: sync() is never called, so indexes and CHECKs live only there.
 * Proposal revision 4: §2.3, D2.
 *
 * name_te stays NULL: no source (§2.3).
 */
module.exports = (sequelize, DataTypes) => {
  const AssemblyConstituency = sequelize.define(
    'AssemblyConstituency',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      publicId: { type: DataTypes.UUID, allowNull: false, unique: true, defaultValue: DataTypes.UUIDV4 },
      acNo: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: false, unique: true },
      reservation: { type: DataTypes.ENUM('GEN', 'SC', 'ST'), allowNull: false },
      parliamentaryConstituencyId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
      ceoDistrictId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
      delimitationOrder: { type: DataTypes.STRING(255), allowNull: true },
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
      tableName: 'assembly_constituencies',
      underscored: true,
      timestamps: true,
    },
  );

  AssemblyConstituency.associate = (models) => {
    AssemblyConstituency.belongsTo(models.ParliamentaryConstituency, { as: 'parliamentaryConstituency', foreignKey: 'parliamentaryConstituencyId' });
    AssemblyConstituency.belongsTo(models.District, { as: 'ceoDistrict', foreignKey: 'ceoDistrictId' });
    AssemblyConstituency.belongsTo(models.GeoSource, { as: 'source', foreignKey: 'sourceId' });
    AssemblyConstituency.belongsTo(models.GeoImportBatch, { as: 'createdBatch', foreignKey: 'createdBatchId' });
    AssemblyConstituency.belongsTo(models.GeoImportBatch, { as: 'updatedBatch', foreignKey: 'updatedBatchId' });
    AssemblyConstituency.hasMany(models.ConstituencyDistrictMapping, { as: 'districtMappings', foreignKey: 'assemblyConstituencyId' });
    AssemblyConstituency.hasMany(models.ConstituencyMandalMapping, { as: 'mandalMappings', foreignKey: 'assemblyConstituencyId' });
    AssemblyConstituency.hasMany(models.ConstituencyVillageMapping, { as: 'villageMappings', foreignKey: 'assemblyConstituencyId' });
  };

  return AssemblyConstituency;
};
