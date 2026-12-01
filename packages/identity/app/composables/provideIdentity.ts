import { tryProvide } from "#layers/director-common/app/utils/injection";

import type { IdentityInstance } from "../session/identityInstance";
import { identityKeys } from "../session/instanceKeys";

/**
 * Publishes an identity instance to the component subtree below the calling component, so
 * `useIdentity(name?)` there resolves it before it looks at the Nuxt app. Call it from a
 * component's `setup` (a layout, say, that owns an impersonation instance).
 *
 * `name` is the instance's name, `"identity"` by default; pass the `name` the instance was built
 * with. Built on `tryProvide`: it provides nothing outside a component and never overrides an
 * instance an ancestor already provided under the same name, so give an instance that lives
 * beside the user's own a name of its own rather than shadowing the default.
 *
 * Returns whether it provided.
 */
export function provideIdentity<TUser>(instance: IdentityInstance<TUser>, name?: string): boolean {
  return tryProvide(identityKeys(name).injectionKey, () => instance);
}
