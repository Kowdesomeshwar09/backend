'use strict';

/**
 * GeoChangeEvent: `geo_change_events` (append-only history of geography changes (0 rows at first load)).
 *
 * Mirrors migration create-geo-change-events exactly (M2 gate G1). The migration is the only
 * schema source: sync() is never called, so indexes and CHECKs live only there.
 * Proposal revision 4: §2.3, §7.2, §14.
 *
 * Append-only: no updated_at. ATTRIBUTE_CHANGED is an addition (see M2_SCHEMA_REVIEW.md).
 */
module.exports = (sequelize, DataTypes) => {
  const GeoChangeEvent = sequelize.define(
    'GeoChangeEvent',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      entityType: { type: DataTypes.ENUM('states', 'districts', 'revenue_divisions', 'mandals', 'revenue_villages', 'zilla_parishads', 'mandal_parishads', 'gram_panchayats', 'gram_panchayat_villages', 'urban_local_bodies', 'ulb_district_mappings', 'ulb_villages', 'ulb_wards', 'parliamentary_constituencies', 'assembly_constituencies', 'constituency_district_mappings', 'constituency_mandal_mappings', 'constituency_village_mappings'), allowNull: false },
      entityId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
      changeType: { type: DataTypes.ENUM('CREATED', 'RENAMED', 'PARENT_CHANGED', 'ATTRIBUTE_CHANGED', 'ABOLISHED', 'MERGED', 'LINK_ADDED', 'LINK_ENDED'), allowNull: false },
      oldValues: { type: DataTypes.JSON, allowNull: true },
      newValues: { type: DataTypes.JSON, allowNull: true },
      validFrom: { type: DataTypes.DATEONLY, allowNull: true },
      validBasis: { type: DataTypes.STRING(255), allowNull: true },
      observedOn: { type: DataTypes.DATEONLY, allowNull: false },
      batchId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
      sourceId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
    },
    {
      tableName: 'geo_change_events',
      underscored: true,
      timestamps: true,
      updatedAt: false,
    },
  );

  GeoChangeEvent.associate = (models) => {
    GeoChangeEvent.belongsTo(models.GeoImportBatch, { as: 'batch', foreignKey: 'batchId' });
    GeoChangeEvent.belongsTo(models.GeoSource, { as: 'source', foreignKey: 'sourceId' });
  };

  return GeoChangeEvent;
};
