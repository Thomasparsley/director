import { onScopeDispose, watch } from "vue";

import type { IdentityTokenLifecycle } from "../session/identityInstance";
import { createTokenLifecycle } from "../session/tokenLifecycle";
import type { IdentitySessionStore } from "../session/storeContract";
import type { SessionExpiredReason, SessionRecoveryOutcome } from "../session/types";
import type { IdentityTimingConfig } from "../config";
import type { IdentityUser } from "../types/user";
import type { IdentityLogger } from "../utils/logger";

export interface UseIdentityTokenLifecycleOptions<TUser = IdentityUser> {
  store: IdentitySessionStore<TUser>
  /** The refresh lead, minimum delay and retry budget; the rest of the timing is ignored. */
  timing: Pick<IdentityTimingConfig, "refreshLeadMs" | "refreshMinDelayMs" | "refreshMaxRetries" | "refreshRetryBaseMs">
  logger: IdentityLogger
  /** Renew the token; rejects only on transient failure. */
  refresh: () => Promise<void>
  /** Trade the refresh token for a new access token once the access token is dead. */
  recoverSession: () => Promise<SessionRecoveryOutcome>
  /** How to settle the session when the token is gone/expired and unrenewable. */
  onExpired?: (reason: SessionExpiredReason) => void
  /** Idle gate; when it returns false the keep-alive flow takes over. */
  shouldRenew?: () => boolean
  /** Called when renewal is due but the user is idle (opens keep-alive). */
  onIdleRefreshDue?: () => void
}

const serverNoop: IdentityTokenLifecycle = {
  resume: () => {},
  pause: () => {},
  resync: () => {},
  reschedule: () => {},
  refreshNow: () => Promise.resolve(),
  isActive: false,
};

/**
 * Production wiring for the token lifecycle: builds `createTokenLifecycle` from the session
 * store and re-arms it whenever the stored expiry changes.
 *
 * Timers are suspended in background tabs and during sleep, so the lifecycle also has to be
 * re-evaluated on visibility/focus/online. That is a separate block, `bindWakeSignals`, so an
 * instance built without a lifecycle leaves no listener behind.
 */
export function useIdentityTokenLifecycle<TUser = IdentityUser>(options: UseIdentityTokenLifecycleOptions<TUser>): IdentityTokenLifecycle {
  if (import.meta.server) {
    return serverNoop;
  }

  const { store, timing, logger } = options;

  const lifecycle = createTokenLifecycle({
    now: () => Date.now(),
    setTimer: (cb, ms) => setTimeout(cb, ms),
    clearTimer: h => clearTimeout(h as ReturnType<typeof setTimeout>),
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    getExpiryMs: () => store.expiresAtMs.value,
    hasToken: () => store.hasAccessToken.value,
    reloadCookie: () => store.syncTokens(),
    reloadExpiry: () => store.syncTokens(),
    refresh: options.refresh,
    canRecoverSession: () => store.hasRefreshToken.value,
    recoverSession: options.recoverSession,
    onExpired: options.onExpired ?? defaultOnExpired,
    shouldRenew: options.shouldRenew,
    onIdleRefreshDue: options.onIdleRefreshDue,
    config: {
      leadMs: timing.refreshLeadMs,
      minDelayMs: timing.refreshMinDelayMs,
      maxRetries: timing.refreshMaxRetries,
      retryBaseMs: timing.refreshRetryBaseMs,
    },
    logger,
  });

  // Default settle: fully log out locally. `createIdentity` passes its own `onExpired`, which
  // lets an attached keep-alive dialog or a registered re-login prompt take the expiry first.
  function defaultOnExpired(): void {
    store.clearToken();
    store.setAnonymous();
  }

  // Re-arm when login/refresh writes a new expiry, or a re-read of the expiry cookie
  // finds another tab's renewal.
  watch(() => store.expiresAtMs.value, () => lifecycle.reschedule());

  onScopeDispose(() => lifecycle.pause());

  return lifecycle;
}
