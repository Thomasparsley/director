// The implementation is tier 0 (`core/permissionGroup.ts`) so the instance assembly can default
// to it without reaching up into composables/; this path stays the one the layer exposes.
export { createIdentityPermissions } from "../core/permissionGroup";
