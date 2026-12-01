import { computed } from "vue";

import { parseExpiry } from "../core/tokenTiming";
import type { IdentityUser } from "../types/user";

import type { IdentitySessionState } from "./sessionState";
import type { IdentitySessionStore, IdentityTokens } from "./storeContract";

export interface CreateIdentitySessionStoreOptions<TUser> {
  state: IdentitySessionState<TUser>
  tokens: IdentityTokens
}

/**
 * Joins the two halves of a store. The state machine and the token view never meet except here:
 * the expiry is the token view's when it has one (it is the value every tab shares and the only
 * one that survives a reload), and the tab's own `refreshAfter` otherwise.
 */
export function createIdentitySessionStore<TUser = IdentityUser>({
  state,
  tokens,
}: CreateIdentitySessionStoreOptions<TUser>): IdentitySessionStore<TUser> {
  return {
    status: state.status,
    user: state.user,
    isAuthorized: state.isAuthorized,
    expiresAtMs: computed(() => {
      const shared = tokens.sharedExpiryMs.value;
      const local = state.localExpiresAtMs.value;
      if (shared === null || local === null) {
        return shared ?? local;
      }
      // An expiry the app wrote can be older than the refresh that followed it; take the later.
      return tokens.expiryWrittenByApp ? Math.max(shared, local) : shared;
    }),
    expiredReason: state.expiredReason,
    hasAccessToken: tokens.hasAccessToken,
    hasRefreshToken: tokens.hasRefreshToken,
    sharedAcrossTabs: tokens.sharedAcrossTabs,
    setAuthenticating: state.setAuthenticating,
    setAuthenticated: state.setAuthenticated,
    setAnonymous: state.setAnonymous,
    setExpired: state.setExpired,

    applyExpiry(refreshAfter) {
      tokens.sync();
      state.setLocalExpiry(parseExpiry(refreshAfter));
    },

    /** With no readable shared expiry (a legacy server) the tab's own is left alone. */
    adoptSharedExpiry() {
      tokens.sync();
      const sharedMs = tokens.sharedExpiryMs.value;
      if (sharedMs !== null) {
        state.setLocalExpiry(sharedMs);
      }
    },

    /**
     * Clears the refresh marker too: every caller reaches here once the session is dead
     * server-side (logout, a rejected refresh, an idle lapse that revoked first). Leaving it
     * set would make startup recovery retry a token that cannot work; clearing it while the
     * server session is alive would throw away a recoverable one, so callers revoke first.
     */
    clearToken() {
      tokens.clear();
      state.setLocalExpiry(null);
    },

    syncTokens: () => tokens.sync(),
    readAccessToken: () => tokens.readAccessToken(),
  };
}
