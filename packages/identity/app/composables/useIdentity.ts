import { hasInjectionContext, inject } from "vue";

import { useNuxtApp } from "#app";

import { IdentityInstanceMissingError } from "../errors/identityError";
import type { IdentityInstance } from "../session/identityInstance";
import { identityKeys } from "../session/instanceKeys";
import type { IdentityUser } from "../types/user";

export type { IdentityInstance } from "../session/identityInstance";

/**
 * Retrieves an identity instance. With no argument that is the default instance, named
 * `"identity"`, whose user shape is the app's `IdentityUser` augmentation; `useIdentity("name")`
 * reads another one, and `useIdentity<MyUser>("name")` types it.
 *
 * It resolves, in this order:
 *
 * 1. the instance `provideIdentity` published to this component subtree under that name;
 * 2. the instance the plugin put on the Nuxt app under that name (`$identityInstance` for the
 *    default name, `$identityInstance:<name>` otherwise). This one stays because route middleware
 *    and plugins run with no component context, so there is nothing to inject from;
 * 3. nothing: it throws {@link IdentityInstanceMissingError}. A name that is not found never falls
 *    back to the default instance, because handing a caller another identity than the one it
 *    asked for would be silent and wrong. The unnamed call is the default, so the default is
 *    already what it gets.
 *
 * This is what app code calls, however often it likes: it has no state of its own. The machinery
 * (watches, wake listeners, the token-refresh timer) is built once per instance by
 * `createIdentity(options)`.
 */
export function useIdentity<TUser = IdentityUser>(name?: string): IdentityInstance<TUser> {
  const keys = identityKeys(name);

  const provided = hasInjectionContext()
    ? inject<IdentityInstance<TUser> | undefined>(keys.injectionKey, undefined)
    : undefined;
  if (provided) {
    return provided;
  }

  const onApp = (useNuxtApp() as Record<string, unknown>)[keys.instanceKey] as IdentityInstance<TUser> | undefined;
  if (onApp) {
    return onApp;
  }
  throw new IdentityInstanceMissingError(keys.name);
}
