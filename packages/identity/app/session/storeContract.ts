/**
 * The session store, as a contract.
 *
 * A store joins two halves that have nothing to do with each other: the session state machine
 * (status, user, expiry, reason) and how token presence is discovered (marker cookies, a JS
 * variable, web storage). The session service, the token lifecycle wiring and the cross-tab
 * exchange only need the contract, so a bearer-token project can use all of them.
 *
 * Tier 0: no Nuxt, no browser global. Everything environmental is passed in.
 */
import type { Ref } from "vue";

import type { IdentityUser } from "../types/user";

import type { SessionExpiredReason, SessionStatus } from "./types";

/** What the shared token view said about the access token at one moment. */
export interface AccessTokenView {
  readonly present: boolean
  readonly expiresAtMs: number | null
}

export interface IdentitySessionStore<TUser = IdentityUser> {
  status: Readonly<Ref<SessionStatus>>
  user: Readonly<Ref<TUser | undefined>>
  isAuthorized: Readonly<Ref<boolean>>
  /** The shared expiry first (the one every tab sees), then the tab's own. */
  expiresAtMs: Readonly<Ref<number | null>>
  expiredReason: Readonly<Ref<SessionExpiredReason | null>>
  hasAccessToken: Readonly<Ref<boolean>>
  hasRefreshToken: Readonly<Ref<boolean>>
  /** True when another tab's writes are visible to `syncTokens()`; enables the cross-tab lock. */
  readonly sharedAcrossTabs: boolean
  setAuthenticating: () => void
  setAuthenticated: (user: TUser) => void
  setAnonymous: () => void
  setExpired: (reason: SessionExpiredReason) => void
  /** Records the new token expiry and re-reads the shared token view. */
  applyExpiry: (refreshAfter: string) => void
  /** Re-reads the shared token view and, when it holds a readable expiry, makes that the expiry. */
  adoptSharedExpiry: () => void
  /** Forgets the local tokens, refresh marker included, and the expiry; does not touch user or status. */
  clearToken: () => void
  /** Synchronous re-read of the shared token view. The one re-read, whatever the view is backed by. */
  syncTokens: () => void
  /** The access-token marker and its expiry read together, as of the last sync. */
  readAccessToken: () => AccessTokenView
}

/**
 * The token half of a store: how presence (and the expiry that travels with it) is discovered.
 * A store reads these and never writes them, except `clear`.
 */
export interface IdentityTokens {
  readonly sharedAcrossTabs: boolean
  readonly hasAccessToken: Readonly<Ref<boolean>>
  readonly hasRefreshToken: Readonly<Ref<boolean>>
  /** The expiry the token view carries, or `null` when it says nothing. */
  readonly sharedExpiryMs: Readonly<Ref<number | null>>
  /** Synchronous re-read of whatever the view is backed by. */
  sync: () => void
  /**
   * True when the app, not the server, writes the expiry this view carries (the in-memory and
   * web-storage adapters). The app's write is not tied to a refresh: a refresh that reports a
   * later `refreshAfter` leaves the older shared expiry standing, and a store that always
   * preferred the shared one would keep scheduling renewals for a moment that has passed. So the
   * store takes the later of the shared and the tab's own. The cookie adapter leaves this unset:
   * the server rewrites its marker with every login and refresh, so the shared expiry leads.
   */
  readonly expiryWrittenByApp?: boolean
  readAccessToken: () => AccessTokenView
  /** Forgets every token this adapter reports, the refresh token included. */
  clear: () => void
}

/**
 * The cookie jar the marker adapter reads. `read` is a tracked read where the jar is reactive;
 * `notify` re-reads one cookie from the browser, synchronously, and tells whoever else holds a
 * ref for it; `expire` removes one.
 */
export interface CookieJarPort {
  read: (name: string) => string | undefined
  expire: (name: string) => void
  notify: (name: string) => void
}
