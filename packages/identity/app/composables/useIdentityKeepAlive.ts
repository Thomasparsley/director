import { onScopeDispose, watch } from "vue";

import { IdentityNotConfiguredError } from "../errors/identityError";
import { createKeepAliveController } from "../session/keepAliveController";

import { createIdentityActivity } from "./createIdentityActivity";
import { useIdentity } from "./useIdentity";

export interface UseIdentityKeepAliveOptions {
  /**
   * Open the "are you still there?" dialog. Receives the absolute deadline (epoch ms)
   * the countdown runs to — already clamped inside the real token expiry, so a
   * countdown rendered from it can never promise time the token does not have.
   */
  openDialog: (deadlineMs: number) => void
  /** Close it again (confirmed, expired, or torn down). */
  closeDialog: () => void
}

const serverNoop = {
  confirm: () => Promise.resolve(),
  cancel: () => {},
};

/**
 * Wires the keep-alive controller into the identity instance — the counterpart of
 * `useIdentityTokenLifecycle`, for the half of the session that needs a dialog.
 *
 * Keep-alive is opt-in: the instance must have been built with `keepAlive` in its options, or
 * this throws {@link IdentityNotConfiguredError}. The timing and logger come from the instance's
 * keep-alive host. The re-login prompt is a separate seam (`useIdentityRelogin`).
 *
 * `name` picks the instance (default `"identity"`); each named instance has its own keep-alive host.
 *
 * Call it once from an app-mounted component (one that has your dialog context) and
 * give it the two paint callbacks. It takes over idle-gating from there: while the
 * user is active the token renews silently, and once they have gone idle a due renewal
 * opens your dialog instead, renewing on `confirm()` or expiring the session when the
 * countdown runs out. Unmounting hands idle-gating and expiry back.
 */
export function useIdentityKeepAlive(options: UseIdentityKeepAliveOptions, name?: string) {
  const identity = useIdentity(name);
  const keepAlive = identity.session.keepAlive;
  if (!keepAlive) {
    throw new IdentityNotConfiguredError(
      "keepAlive",
      "[identity] useIdentityKeepAlive() needs keep-alive, and this identity instance was built "
      + "without it. Pass `keepAlive: true` (or its timing) in the identity options.",
    );
  }
  // After the check, so a misconfiguration fails on the server render too, not only in the browser.
  if (import.meta.server) {
    return serverNoop;
  }
  const { timing, logger } = keepAlive;
  const { isIdle } = createIdentityActivity({ timing });

  const controller = createKeepAliveController({
    now: () => Date.now(),
    setTimer: (cb, ms) => setTimeout(cb, ms),
    clearTimer: h => clearTimeout(h as ReturnType<typeof setTimeout>),
    getExpiryMs: () => keepAlive.expiresAtMs.value,
    openKeepAliveDialog: options.openDialog,
    closeKeepAliveDialog: options.closeDialog,
    refreshNow: () => keepAlive.refreshSession(),
    expireSession: reason => keepAlive.expireSession(reason),
    config: {
      countdownMs: timing.keepAliveCountdownMs,
      safetyMarginMs: timing.keepAliveSafetyMarginMs,
    },
    logger,
  });

  // Take over idle-gating and expiry: from here on, idle blocks silent renewal and an expiry
  // runs through the dialog rather than the default settle.
  const detach = keepAlive.attach({
    isIdle: () => isIdle.value,
    onIdleRefreshDue: () => controller.requestKeepAlive(),
    onExpired: reason => controller.handleExpired(reason),
  });

  // Authorization can also drop from outside the countdown — a deliberate logout, a
  // rejected refresh. Tear the dialog down rather than leaving it counting toward an
  // expiry for a session that is already gone. (An expiry the controller drove itself
  // has closed the dialog before it gets here, so this is a no-op for that path.)
  watch(identity.viewer.isAuthorized, (authorized) => {
    if (!authorized) {
      controller.cancel();
    }
  });

  onScopeDispose(() => {
    detach();
    controller.cancel();
  });

  return {
    /** The user said they are still here: renew and close. */
    confirm: () => controller.confirm(),
    /** Tear the dialog down without expiring (e.g. the user logged out deliberately). */
    cancel: () => controller.cancel(),
  };
}
