import { resolveIdentityOptions } from "#layers/director-identity/app/kit/config";
import { createPasskeyClient, useIdentity } from "#layers/director-identity/app/kit/nuxt";

import { identityOptions } from "../utils/identityOptions";

/**
 * The playground's passkey client, from kit exports only. The layer no longer reads its
 * configuration on a block's behalf, so the app hands the client what it needs: the passkey API,
 * the ceremony and a logger from the same options its plugin passed to `identityPluginSetup`, and
 * the identity instance that plugin built (`useIdentity()`), whose `session.adopt` is how
 * `adoptSession` tells the session about a login the app completed itself. No second store, no
 * auto-imported composable.
 */
export function usePlaygroundPasskey() {
  const options = resolveIdentityOptions(identityOptions);

  return createPasskeyClient({
    passkeyApi: options.passkeyApi,
    passkeyCeremony: options.passkeyCeremony,
    logger: options.logger("Identity:Passkey"),
    identity: useIdentity(),
  });
}
