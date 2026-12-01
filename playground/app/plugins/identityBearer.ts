import { createIdentityInstance } from "#layers/director-identity/app/kit/nuxt";
import {
  createIdentitySession,
  createIdentitySessionStore,
  createInMemoryTokens,
  createReloginCoordinator,
  createSessionState,
} from "#layers/director-identity/app/kit/session";

import { makeBearerMockApi } from "../utils/bearerMockApi";

// The bearer recipe: a SECOND instance, named "bearer", beside the default one that
// `identity.ts` boots. Its token lives in this JS realm (`createInMemoryTokens`), not in a cookie,
// so it has no cookie names to clash with the default instance's (and `createNuxtSessionStore`,
// which would claim them, is not used). It is assembled by hand from tier-0 blocks and
// `createIdentityInstance`: no lifecycle (the mock has no refresh endpoint, so there is nothing to
// schedule), no keep-alive, no bootstrap (an in-memory token cannot survive a reload, so the
// session starts anonymous on both sides of the render and hydration has nothing to correct).
//
// The plugin `name` follows `identityInstance:<instanceName>`, and the instance is provided under
// that key, so `useIdentity("bearer")` finds it. Nothing here calls `useIdentity()` during setup;
// a plugin that did would list `dependsOn: ["identityInstance:bearer"]`.
export default defineNuxtPlugin({
  name: "identityInstance:bearer",
  enforce: "pre",
  parallel: true,
  setup() {
    const tokens = createInMemoryTokens();
    const store = createIdentitySessionStore({ state: createSessionState(), tokens });
    const api = makeBearerMockApi(tokens);
    const session = createIdentitySession({ store, api, fetchUser: () => api.fetchUser() });

    store.setAnonymous();

    const instance = createIdentityInstance({
      store,
      session,
      relogin: createReloginCoordinator(),
    });

    return { provide: { "identityInstance:bearer": instance } };
  },
});
