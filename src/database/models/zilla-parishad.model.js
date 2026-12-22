'use strict';

/**
 * ZillaParishad: `zilla_parishads` (31 Zilla Parishads).
 *
 * Mirrors migration create-zilla-parishads exactly (M2 gate G1). The migration is the only
 * schema source: sync() is never called, so indexes and CHECKs live only there.
 * Proposal revision 4: §2.3, §3.
 */
module.exports = (sequelize, DataTypes) => {
  const ZillaParishad = sequelize.define(
    'ZillaParishad',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      publicId: { type: DataTypes.UUID, allowNull: false, unique: true, defaultValue: DataTypes.UUIDV4 },
      districtId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
      districtLinkStatus: { type: DataTypes.ENUM('VERIFIED', 'DERIVED', 'UNVERIFIED'), allowNull: false },
      districtLinkBasis: { type: DataTypes.STRING(255), allowNull: false },
      lgdCode: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, unique: true },
      lgdVersion: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: false },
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
      tableName: 'zilla_parishads',
      underscored: true,
      timestamps: true,
    },
  );

  ZillaParishad.associate = (models) => {
    ZillaParishad.belongsTo(models.District, { as: 'district', foreignKey: 'districtId' });
    ZillaParishad.belongsTo(models.GeoSource, { as: 'source', foreignKey: 'sourceId' });
    ZillaParishad.belongsTo(models.GeoImportBatch, { as: 'createdBatch', foreignKey: 'createdBatchId' });
    ZillaParishad.belongsTo(models.GeoImportBatch, { as: 'updatedBatch', foreignKey: 'updatedBatchId' });
    ZillaParishad.hasMany(models.MandalParishad, { as: 'mandalParishads', foreignKey: 'zillaParishadId' });
  };

  return ZillaParishad;
};
