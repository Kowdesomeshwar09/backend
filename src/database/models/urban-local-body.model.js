'use strict';

/**
 * UrbanLocalBody: `urban_local_bodies` (161 ULBs).
 *
 * Mirrors migration create-urban-local-bodies exactly (M2 gate G1). The migration is the only
 * schema source: sync() is never called, so indexes and CHECKs live only there.
 * Proposal revision 4: §2.3, D3, D4.
 *
 * Official name of LGD 251664 stays "Hyderabad"; "GHMC" is only an UNVERIFIED alias (D3).
 *
 * No census_2011_code column (your U9 decision): in the LGD ULB export the field "Census 2011 Code" equals "Localbody Type Code" in all 161 rows (4 = Municipal Corporation, 5 = Municipality), so it holds no Census 2011 code. The raw file is unchanged; ulb_type is taken from "Localbody Type Name" only.
 *
 * ULB <-> district is held in ulb_district_mappings (D4), the authoritative many-to-many relationship. primary_district_id is only a display default: it is filled solely when an official source names ONE district for the ULB, its provenance is primary_district_source_id, and the import checks that the same pair exists as a VERIFIED row in ulb_district_mappings. It is never used for access control or completeness.
 */
module.exports = (sequelize, DataTypes) => {
  const UrbanLocalBody = sequelize.define(
    'UrbanLocalBody',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      publicId: { type: DataTypes.UUID, allowNull: false, unique: true, defaultValue: DataTypes.UUIDV4 },
      lgdCode: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, unique: true },
      lgdVersion: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: false },
      ulbType: { type: DataTypes.ENUM('MUNICIPAL_CORPORATION', 'MUNICIPALITY'), allowNull: false },
      census2001Code: { type: DataTypes.STRING(20), allowNull: true, field: 'census_2001_code' },
      primaryDistrictId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
      primaryDistrictSourceId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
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
      tableName: 'urban_local_bodies',
      underscored: true,
      timestamps: true,
    },
  );

  UrbanLocalBody.associate = (models) => {
    UrbanLocalBody.belongsTo(models.District, { as: 'primaryDistrict', foreignKey: 'primaryDistrictId' });
    UrbanLocalBody.belongsTo(models.GeoSource, { as: 'primaryDistrictSource', foreignKey: 'primaryDistrictSourceId' });
    UrbanLocalBody.belongsTo(models.GeoSource, { as: 'source', foreignKey: 'sourceId' });
    UrbanLocalBody.belongsTo(models.GeoImportBatch, { as: 'createdBatch', foreignKey: 'createdBatchId' });
    UrbanLocalBody.belongsTo(models.GeoImportBatch, { as: 'updatedBatch', foreignKey: 'updatedBatchId' });
    UrbanLocalBody.hasMany(models.UlbDistrictMapping, { as: 'ulbDistrictMappings', foreignKey: 'urbanLocalBodyId' });
    UrbanLocalBody.hasMany(models.UlbVillage, { as: 'ulbVillages', foreignKey: 'urbanLocalBodyId' });
    UrbanLocalBody.hasMany(models.UlbWard, { as: 'wards', foreignKey: 'urbanLocalBodyId' });
  };

  return UrbanLocalBody;
};
