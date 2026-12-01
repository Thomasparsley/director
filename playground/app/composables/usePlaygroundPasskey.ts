import { createPasskeyClient } from "#layers/director-identity/app/composables/createPasskeyClient";
import { resolveIdentityOptionsFromAppConfig } from "#layers/director-identity/app/composables/resolveIdentityOptionsFromAppConfig";
import { useIdentityAuthentication } from "#layers/director-identity/app/composables/useIdentityAuthentication";
import { useSessionStore } from "#layers/director-identity/app/session/store";

/**
 * The playground's passkey client. The layer no longer reads its configuration on a
 * block's behalf, so the app hands each block what it needs: here, from the same options
 * the layer's plugin resolved (`identity` in app.config). `useIdentityAuthentication` is
 * memoised per app, so this reaches the session the plugin already built.
 */
export function usePlaygroundPasskey() {
  const options = resolveIdentityOptionsFromAppConfig();
  const store = useSessionStore({ cookieNames: options.cookies });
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
