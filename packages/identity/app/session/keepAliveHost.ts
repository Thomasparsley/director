/**
 * The keep-alive host: what an instance built WITH keep-alive offers a component that paints the
 * "are you still there?" dialog, and what it takes back from it.
 *
 * The token lifecycle is built before any component mounts, so its idle gate, its idle-renewal
 * hook and its expiry hook have to exist already. `createKeepAliveHost` returns them as a
 * {@link KeepAliveGate} that consults whichever {@link KeepAliveBinding} is attached at the
 * moment it is asked, and does the ordinary thing (idle never gates, nobody handles expiry)
 * while none is. The late binding lives here, in one closure, instead of in setters on the
 * session.
 *
 * Tier 0: no Nuxt, no browser global.
 */
import type { Ref } from "vue";

import type { IdentityTimingConfig } from "../config";
import { noopIdentityLogger } from "../utils/logger";
import type { IdentityLogger } from "../utils/logger";

import type { SessionExpiredReason } from "./types";

/** The slice of timing keep-alive reads. */
export type KeepAliveTiming = Pick<IdentityTimingConfig, "keepAliveCountdownMs" | "keepAliveSafetyMarginMs" | "idleAfterMs">;

/** What the dialog component hands the host when it mounts. */
export interface KeepAliveBinding {
  /** True while the user is idle; an idle user's renewal opens the dialog instead. */
  isIdle: () => boolean
  /** A renewal fell due while the user is idle. */
  onIdleRefreshDue: () => void
  /** The session expired (token gone, refresh refused, idle lapse); settle it through the dialog. */
  onExpired: (reason: SessionExpiredReason) => void
}

export interface IdentityKeepAliveHost {
  readonly timing: KeepAliveTiming
  readonly logger: IdentityLogger
  readonly expiresAtMs: Readonly<Ref<number | null>>
  /** Renews the token now, bypassing the idle gate (the user confirmed). */
  refreshSession: () => Promise<void>
  /**
   * Settles the session as expired (kept user, dropped authorization). An idle lapse revokes
   * server-side before the local tokens go, because it is the one expiry reason whose session is
   * still alive at the backend.
   */
  expireSession: (reason: SessionExpiredReason) => Promise<void>
  /** Takes over idle gating and expiry; returns the function that gives them back. */
  attach: (binding: KeepAliveBinding) => () => void
}

/** The hooks the token lifecycle is built with. */
export interface KeepAliveGate {
  shouldRenew: () => boolean
  onIdleRefreshDue: () => void
  /** True when an attached binding took the expiry; false leaves it to the caller's default. */
  handleExpired: (reason: SessionExpiredReason) => boolean
}

/** The gate of an instance without keep-alive: idle never blocks renewal, nobody takes an expiry. */
export const openKeepAliveGate: KeepAliveGate = {
  shouldRenew: () => true,
  onIdleRefreshDue: () => {},
  handleExpired: () => false,
};

export interface KeepAliveHostDeps {
  timing: KeepAliveTiming
  logger?: IdentityLogger
  expiresAtMs: Readonly<Ref<number | null>>
  /** Called lazily, so the lifecycle it belongs to may be built after the host. */
  refresh: () => Promise<void>
  /** Drops authorization, then (for an idle lapse) revokes, then forgets the tokens. */
  expireSession: (reason: SessionExpiredReason) => Promise<void>
}

export function createKeepAliveHost(deps: KeepAliveHostDeps): { host: IdentityKeepAliveHost, gate: KeepAliveGate } {
  let binding: KeepAliveBinding | null = null;

  const host: IdentityKeepAliveHost = {
    timing: deps.timing,
    logger: deps.logger ?? noopIdentityLogger,
    expiresAtMs: deps.expiresAtMs,
    refreshSession: () => deps.refresh(),
    expireSession: deps.expireSession,
    attach(next) {
      binding = next;
      return () => {
        if (binding === next) {
          binding = null;
        }
      };
    },
  };

  const gate: KeepAliveGate = {
    shouldRenew: () => !(binding?.isIdle() ?? false),
    onIdleRefreshDue: () => binding?.onIdleRefreshDue(),
    handleExpired(reason) {
      if (!binding) {
        return false;
      }
      binding.onExpired(reason);
      return true;
    },
  };

  return { host, gate };
}
