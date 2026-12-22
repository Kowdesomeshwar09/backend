'use strict';

/**
 * UlbWard: `ulb_wards` (3,453 LGD wards (D8)).
 *
 * Mirrors migration create-ulb-wards exactly (M2 gate G1). The migration is the only
 * schema source: sync() is never called, so indexes and CHECKs live only there.
 * Proposal revision 4: §2.3, §5.2, §14, D8.
 *
 * Name columns are VARCHAR(255): 15 LGD ward names are longer than 150 characters (up to 250).
 */
module.exports = (sequelize, DataTypes) => {
  const UlbWard = sequelize.define(
    'UlbWard',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      publicId: { type: DataTypes.UUID, allowNull: false, unique: true, defaultValue: DataTypes.UUIDV4 },
      urbanLocalBodyId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
      lgdCode: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, unique: true },
      wardNumber: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: false },
      nameEn: { type: DataTypes.STRING(255), allowNull: false },
      nameTe: { type: DataTypes.STRING(255), allowNull: true },
      searchKey: { type: DataTypes.STRING(255), allowNull: false },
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
      tableName: 'ulb_wards',
      underscored: true,
      timestamps: true,
    },
  );

  UlbWard.associate = (models) => {
    UlbWard.belongsTo(models.UrbanLocalBody, { as: 'urbanLocalBody', foreignKey: 'urbanLocalBodyId' });
    UlbWard.belongsTo(models.GeoSource, { as: 'source', foreignKey: 'sourceId' });
    UlbWard.belongsTo(models.GeoImportBatch, { as: 'createdBatch', foreignKey: 'createdBatchId' });
    UlbWard.belongsTo(models.GeoImportBatch, { as: 'updatedBatch', foreignKey: 'updatedBatchId' });
  };

  return UlbWard;
};
