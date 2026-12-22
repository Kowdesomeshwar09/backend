'use strict';

/**
 * ParliamentaryConstituency: `parliamentary_constituencies` (17 PCs (CEO)).
 *
 * Mirrors migration create-parliamentary-constituencies exactly (M2 gate G1). The migration is the only
 * schema source: sync() is never called, so indexes and CHECKs live only there.
 * Proposal revision 4: §2.3.
 */
module.exports = (sequelize, DataTypes) => {
  const ParliamentaryConstituency = sequelize.define(
    'ParliamentaryConstituency',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      publicId: { type: DataTypes.UUID, allowNull: false, unique: true, defaultValue: DataTypes.UUIDV4 },
      pcNo: { type: DataTypes.TINYINT.UNSIGNED, allowNull: false, unique: true },
      reservation: { type: DataTypes.ENUM('GEN', 'SC', 'ST'), allowNull: false },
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
      tableName: 'parliamentary_constituencies',
      underscored: true,
      timestamps: true,
    },
  );

  ParliamentaryConstituency.associate = (models) => {
    ParliamentaryConstituency.belongsTo(models.GeoSource, { as: 'source', foreignKey: 'sourceId' });
    ParliamentaryConstituency.belongsTo(models.GeoImportBatch, { as: 'createdBatch', foreignKey: 'createdBatchId' });
    ParliamentaryConstituency.belongsTo(models.GeoImportBatch, { as: 'updatedBatch', foreignKey: 'updatedBatchId' });
    ParliamentaryConstituency.hasMany(models.AssemblyConstituency, { as: 'assemblyConstituencies', foreignKey: 'parliamentaryConstituencyId' });
  };

  return ParliamentaryConstituency;
};
