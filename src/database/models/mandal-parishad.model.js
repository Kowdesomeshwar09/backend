'use strict';

/**
 * MandalParishad: `mandal_parishads` (565 Mandal Parishads).
 *
 * Mirrors migration create-mandal-parishads exactly (M2 gate G1). The migration is the only
 * schema source: sync() is never called, so indexes and CHECKs live only there.
 * Proposal revision 4: §2.3.
 */
module.exports = (sequelize, DataTypes) => {
  const MandalParishad = sequelize.define(
    'MandalParishad',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      publicId: { type: DataTypes.UUID, allowNull: false, unique: true, defaultValue: DataTypes.UUIDV4 },
      zillaParishadId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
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
      tableName: 'mandal_parishads',
      underscored: true,
      timestamps: true,
    },
  );

  MandalParishad.associate = (models) => {
    MandalParishad.belongsTo(models.ZillaParishad, { as: 'zillaParishad', foreignKey: 'zillaParishadId' });
    MandalParishad.belongsTo(models.GeoSource, { as: 'source', foreignKey: 'sourceId' });
    MandalParishad.belongsTo(models.GeoImportBatch, { as: 'createdBatch', foreignKey: 'createdBatchId' });
    MandalParishad.belongsTo(models.GeoImportBatch, { as: 'updatedBatch', foreignKey: 'updatedBatchId' });
    MandalParishad.hasMany(models.GramPanchayat, { as: 'gramPanchayats', foreignKey: 'mandalParishadId' });
  };

  return MandalParishad;
};
