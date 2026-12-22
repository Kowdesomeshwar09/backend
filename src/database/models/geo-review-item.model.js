'use strict';

/**
 * GeoReviewItem: `geo_review_items` (records that need a human decision; never master data).
 *
 * Mirrors migration create-geo-review-items exactly (M2 gate G1). The migration is the only
 * schema source: sync() is never called, so indexes and CHECKs live only there.
 * Proposal revision 4: §2.3, §8, §14.
 *
 * Resolving an item never edits master data directly (§8 rule 4).
 *
 * OPEN: resolved_by_user_id and resolved_at are both NULL. RESOLVED or DISMISSED: both are NOT NULL (ck_..._resolved_at and ck_..._resolver; the model validator mirrors them).
 */
module.exports = (sequelize, DataTypes) => {
  const GeoReviewItem = sequelize.define(
    'GeoReviewItem',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      itemType: { type: DataTypes.STRING(60), allowNull: false },
      severity: { type: DataTypes.ENUM('OPEN', 'INFO'), allowNull: false },
      entityType: { type: DataTypes.ENUM('states', 'districts', 'revenue_divisions', 'mandals', 'revenue_villages', 'zilla_parishads', 'mandal_parishads', 'gram_panchayats', 'gram_panchayat_villages', 'urban_local_bodies', 'ulb_district_mappings', 'ulb_villages', 'ulb_wards', 'parliamentary_constituencies', 'assembly_constituencies', 'constituency_district_mappings', 'constituency_mandal_mappings', 'constituency_village_mappings'), allowNull: true },
      entityId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
      sourceFile: { type: DataTypes.STRING(500), allowNull: true },
      sourceRow: { type: DataTypes.JSON, allowNull: true },
      recommendedResolution: { type: DataTypes.TEXT, allowNull: true },
      reviewStatus: { type: DataTypes.ENUM('OPEN', 'RESOLVED', 'DISMISSED'), allowNull: false, defaultValue: 'OPEN' },
      resolutionNote: { type: DataTypes.TEXT, allowNull: true },
      resolvedByUserId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
      resolvedAt: { type: DataTypes.DATE, allowNull: true },
      batchId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
    },
    {
      tableName: 'geo_review_items',
      underscored: true,
      timestamps: true,
      validate: {
        // Mirrors ck_geo_review_items_resolved_at and ck_geo_review_items_resolver.
        resolutionMatchesStatus() {
          const open = this.reviewStatus === 'OPEN';
          const hasUser = this.resolvedByUserId !== null && this.resolvedByUserId !== undefined;
          const hasTime = this.resolvedAt !== null && this.resolvedAt !== undefined;
          if (open ? hasUser || hasTime : !(hasUser && hasTime)) {
            throw new Error('OPEN review items have no resolver and no resolved_at; RESOLVED or DISMISSED items need both');
          }
        },
      },
    },
  );

  GeoReviewItem.associate = (models) => {
    GeoReviewItem.belongsTo(models.User, { as: 'resolvedByUser', foreignKey: 'resolvedByUserId' });
    GeoReviewItem.belongsTo(models.GeoImportBatch, { as: 'batch', foreignKey: 'batchId' });
  };

  return GeoReviewItem;
};
