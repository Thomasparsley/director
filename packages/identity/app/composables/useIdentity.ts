import { useNuxtApp } from "#app";

import { IdentityInstanceMissingError } from "../errors/identityError";
import type { IdentityInstance } from "../session/identityInstance";

export type { IdentityInstance } from "../session/identityInstance";

/**
 * Retrieves the singleton identity instance registered by the plugin.
 *
 * This is what app code calls, however often it likes: it is a property read off
 * the Nuxt app, with no state of its own. The machinery — watches, wake listeners,
 * the token-refresh timer — is built once by `createIdentity(options)`, which only
 * the plugin calls.
 */
export function useIdentity(): IdentityInstance {
  const { $identityInstance } = useNuxtApp() as { $identityInstance?: IdentityInstance };
  if (!$identityInstance) {
    throw new IdentityInstanceMissingError();
  }
  return $identityInstance;
}
