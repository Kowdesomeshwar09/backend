'use strict';

/**
 * User — an internal portal account (BRS administrator / leader).
 *
 * M1 defines only the table and model. Login, password hashing, sessions,
 * roles and geographic scope are implemented in M3.
 *
 * Notes:
 * - `leaders` (organisational profiles) are a separate table added in M4;
 *   a leader may exist without a user account.
 * - Citizens are NOT users; their data lives in restricted tables in M5.
 * - `public_id` (UUID) is what APIs expose; the numeric `id` stays internal.
 * - The default scope never returns `password_hash`.
 */
module.exports = (sequelize, DataTypes) => {
  const User = sequelize.define(
    'User',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      publicId: { type: DataTypes.UUID, allowNull: false, unique: true, defaultValue: DataTypes.UUIDV4 },
      username: { type: DataTypes.STRING(64), allowNull: false, unique: true },
      email: { type: DataTypes.STRING(254), allowNull: true, unique: true, validate: { isEmail: true } },
      mobile: { type: DataTypes.STRING(15), allowNull: true },
      fullName: { type: DataTypes.STRING(150), allowNull: false },
      passwordHash: { type: DataTypes.STRING(255), allowNull: true },
      preferredLanguage: { type: DataTypes.ENUM('en', 'te'), allowNull: false, defaultValue: 'en' },
      status: {
        type: DataTypes.ENUM('ACTIVE', 'INACTIVE', 'LOCKED'),
        allowNull: false,
        defaultValue: 'ACTIVE',
      },
      lastLoginAt: { type: DataTypes.DATE, allowNull: true },
    },
    {
      tableName: 'users',
      underscored: true,
      paranoid: true, // soft delete via deleted_at; accounts are never hard-deleted
      defaultScope: { attributes: { exclude: ['passwordHash'] } },
      scopes: { withPassword: { attributes: { include: ['passwordHash'] } } },
    },
  );

  return User;
};
