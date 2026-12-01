/** The permission walkers (tier 0): pure functions over the app's own permission shapes. */

export { permissionsSatisfy, scopeChainHasAnyPermission, scopeChainSatisfies } from "../core/permissions";

export type {
  EntityScopedPermissionCollection,
  HasUserPermissionArgument,
  IdentityPermission,
  IdentityPermissionsAdapter,
} from "../types/permissions";
