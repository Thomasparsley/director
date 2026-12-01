import { resolveIdentityOptions } from "#layers/director-identity/app/kit/config";
import { createNuxtSessionStore, createPasskeyClient } from "#layers/director-identity/app/kit/nuxt";

import { identityOptions } from "../utils/identityOptions";

/**
 * The playground's passkey client. The layer no longer reads its configuration on a
 * block's behalf, so the app hands each block what it needs: here, from the same options
 * its plugin passed to `identityPluginSetup`. `useIdentityAuthentication` (an
 * auto-imported composable, not a kit export) is memoised per app, so this reaches the session
 * the plugin already built.
 */
export function usePlaygroundPasskey() {
  const options = resolveIdentityOptions(identityOptions);
  const store = createNuxtSessionStore({ cookieNames: options.cookies });
  const auth = useIdentityAuthentication({
    api: options.api,
    logger: options.logger("Identity:Auth"),
    store,
    crossTab: options.crossTab,
  });

  return createPasskeyClient({
    passkeyApi: options.passkeyApi,
    passkeyCeremony: options.passkeyCeremony,
    logger: options.logger("Identity:Passkey"),
    store,
    auth,
  });
}
