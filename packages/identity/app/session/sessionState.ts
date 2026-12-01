import type { Ref } from "vue";
import { computed, ref } from "vue";

import type { IdentityUser } from "../types/user";

import { SessionStatuses } from "./types";
import type { SessionExpiredReason, SessionState, SessionStatus } from "./types";

/**
 * The state-machine half of a store. Tier 0: plain refs unless the caller hands in the ref that
 * should back it (the Nuxt store passes a `useState` ref, so the state travels in the SSR payload).
 */
export interface IdentitySessionState<TUser = IdentityUser> {
  status: Readonly<Ref<SessionStatus>>
  user: Readonly<Ref<TUser | undefined>>
  isAuthorized: Readonly<Ref<boolean>>
  expiredReason: Readonly<Ref<SessionExpiredReason | null>>
  /** The expiry this tab last saw in a login or refresh, before any shared view. */
  localExpiresAtMs: Readonly<Ref<number | null>>
  setAuthenticating: () => void
  setAuthenticated: (user: TUser) => void
  setAnonymous: () => void
  setExpired: (reason: SessionExpiredReason) => void
  setLocalExpiry: (ms: number | null) => void
}

export function createInitialSessionState<TUser = IdentityUser>(): SessionState<TUser> {
  return {
    status: SessionStatuses.Unknown,
    user: undefined,
    expiresAtMs: null,
    expiredReason: null,
  };
}

export function createSessionState<TUser = IdentityUser>(
  backing: Ref<SessionState<TUser>> = ref(createInitialSessionState<TUser>()) as Ref<SessionState<TUser>>,
): IdentitySessionState<TUser> {
  const state = backing;

  return {
    status: computed(() => state.value.status),
    user: computed(() => state.value.user),
    isAuthorized: computed(() => state.value.status === SessionStatuses.Authenticated),
    expiredReason: computed(() => state.value.expiredReason),
    localExpiresAtMs: computed(() => state.value.expiresAtMs),
    setAuthenticating() {
      state.value.status = SessionStatuses.Authenticating;
    },
    setAuthenticated(nextUser) {
      state.value.user = nextUser;
      state.value.status = SessionStatuses.Authenticated;
      state.value.expiredReason = null;
    },
    setAnonymous() {
      state.value.user = undefined;
      state.value.status = SessionStatuses.Anonymous;
      state.value.expiredReason = null;
    },
    setExpired(reason) {
      state.value.status = SessionStatuses.Expired;
      state.value.expiredReason = reason;
    },
    setLocalExpiry(ms) {
      state.value.expiresAtMs = ms;
    },
  };
}
