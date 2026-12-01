import type { IdentityUser } from "./user";

/**
 * Permissions are plain strings here: the layer checks membership and walks
 * inheritance chains, but the actual permission vocabulary belongs to the app.
 * An app that wants literal-union safety can wrap `hasUserPermission` with its
 * own narrower type.
 */
export type IdentityPermission = string;

export interface EntityScopedPermissionCollection {
  permissions: IdentityPermission[]
  inheritsFrom?: EntityScopedPermissionCollection | undefined | null
}

export type HasUserPermissionArgument = {
  collection?: EntityScopedPermissionCollection
} & (
  { permission: IdentityPermission }
  | { permissions: Array<IdentityPermission> }
);

/**
 * Teaches the layer how to read permissions off the app's user shape. Both hooks are
 * optional: without them every permission check simply answers `false` (except the
 * scope-chain path, which carries its own permission lists).
 */
export interface IdentityPermissionsAdapter<TUser = IdentityUser> {
  /** A user with full access short-circuits every permission check to `true`. */
  hasFullAccess?: (user: TUser) => boolean
  /** The flat permission list granted to the user (e.g. from their role). */
  permissionsOf?: (user: TUser) => readonly IdentityPermission[] | undefined
}
