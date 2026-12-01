import { useNuxtApp } from "#app";

import { browserLockManager, createCrossTabExchange, passThroughCrossTab } from "../session/crossTabExchange";
import { identityKeys } from "../session/instanceKeys";
import type { IdentitySession } from "../session/identityInstance";
import { createIdentitySession } from "../session/sessionService";
import type { IdentitySessionStore } from "../session/storeContract";
import type { ResolvedIdentityOptions } from "../config";
import type { IdentityApi } from "../types/identityApi";
import type { IdentityUser } from "../types/user";
import type { IdentityLogger } from "../utils/logger";

export type { LoginOutcome } from "../session/sessionService";

// Memoised on the (per-request) Nuxt app. The service owns the bootstrap single-flight
// latch, so a second instance would carry its own — quietly reintroducing the duplicate
// `me` round-trip that latch exists to prevent. One service per app, shared by every
// composable that reaches for it. Per instance name: two named instances each get their own.

export interface UseIdentityAuthenticationOptions<TUser = IdentityUser> {
  /** The app's API; the state machine's only door to the backend. */
  api: IdentityApi<TUser>
  logger: IdentityLogger
  store: IdentitySessionStore<TUser>
  /** The cross-tab lock name and lock manager; see `IdentityOptions.crossTab`. */
  crossTab: ResolvedIdentityOptions["crossTab"]
  /** The instance name; default `"identity"`. Picks the memo key. */
  name?: string
}

/**
 * Production wiring for the identity state machine: hands the app's API
 * to `createIdentitySession`. The flows themselves live in the (dependency-injected,
 * unit-tested) service; what `fetchUser` actually speaks — REST, GraphQL, a mock —
 * is whatever the app put behind its `IdentityApi`.
 */
export function useIdentityAuthentication<TUser = IdentityUser>({
  api,
  logger,
  store,
  crossTab,
  name,
}: UseIdentityAuthenticationOptions<TUser>): IdentitySession<TUser> {
  const SESSION_MEMO_KEY = identityKeys(name).sessionMemo;
  const nuxtApp = useNuxtApp() as unknown as Record<string, unknown>;
  const existing = nuxtApp[SESSION_MEMO_KEY] as IdentitySession<TUser> | undefined;
  if (existing) {
    return existing;
  }

  const session = createIdentitySession<TUser>({
    store,
    api,
    fetchUser: () => api.fetchUser(),
    logger,
    // Only the browser holds the cookie jar a rotated refresh token is written into.
    canRecoverByDefault: () => import.meta.client === true,
    // One token exchange per browser profile. On the server `browserLockManager()` is
    // `undefined` and the exchange runs directly; `locks: false` opts out everywhere. A store
    // whose tokens no other tab can see (`sharedAcrossTabs: false`) has no peer to serialise
    // against, so its exchanges run as they are.
    crossTab: store.sharedAcrossTabs
      ? createCrossTabExchange({
          locks: crossTab.locks === false ? undefined : (crossTab.locks ?? browserLockManager()),
          lockName: crossTab.lockName,
          now: () => Date.now(),
          reloadTokens: () => store.syncTokens(),
          readAccessToken: () => store.readAccessToken(),
        })
      : passThroughCrossTab,
  });

  nuxtApp[SESSION_MEMO_KEY] = session;
  return session;
}
