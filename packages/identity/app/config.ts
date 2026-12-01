import type { IdentityApi, IdentityChallengeApi } from "./types/identityApi";
import type { IdentityPasskeyApi, PasskeyCeremony } from "./types/passkeyApi";
import type { IdentityPermissionsAdapter } from "./types/permissions";
import { identityLockName } from "./session/crossTabExchange";
import { assertIdentityName, defaultIdentityName } from "./session/instanceKeys";
import type { LockManagerLike } from "./session/crossTabExchange";
import type { KeepAliveTiming } from "./session/keepAliveHost";
import { noopIdentityLogger } from "./utils/logger";
import type { IdentityLogger } from "./utils/logger";
import type { IdentityUser } from "./types/user";

/**
 * Production defaults for identity timing. Every value is milliseconds unless the
 * name says otherwise. Apps override any of them through `IdentityOptions.timing`;
 * tests override by passing explicit values into the session/lifecycle factories, so
 * the numbers here only describe defaults.
 */
export interface IdentityTimingConfig {
  /**
   * Renew the access token this long before it expires. The server treats
   * `refreshAfter` as the token's actual expiry, so the effective sliding
   * window is `tokenLifetime - refreshLeadMs`.
   */
  refreshLeadMs: number

  /**
   * Floor for the scheduled refresh delay. Prevents a hot loop when the token
   * is already within (or past) the lead window at scheduling time.
   */
  refreshMinDelayMs: number

  /** Attempts for a single transient-failure refresh before giving up. */
  refreshMaxRetries: number

  /** Base delay for the exponential backoff between refresh retries. */
  refreshRetryBaseMs: number

  /**
   * A user with no pointer/keyboard/scroll/touch activity for this long is
   * considered idle. Once idle, the session is not silently renewed; the
   * keep-alive dialog is shown instead.
   */
  idleAfterMs: number

  /**
   * How long the keep-alive ("are you still there?") dialog stays open before
   * it gives up and drops the session to `expired`. Clamped at runtime so it
   * never outlives the real token expiry.
   */
  keepAliveCountdownMs: number

  /**
   * Keep the keep-alive countdown's deadline this far inside the real token
   * expiry, so confirming at the last second still leaves time for the renewal
   * round-trip to land.
   */
  keepAliveSafetyMarginMs: number

  /** Abort an identity REST call that has not responded within this budget. */
  requestTimeoutMs: number
}

export const defaultIdentityTiming: IdentityTimingConfig = {
  refreshLeadMs: 2 * 60_000,
  refreshMinDelayMs: 5_000,
  refreshMaxRetries: 3,
  refreshRetryBaseMs: 1_000,
  idleAfterMs: 10 * 60_000,
  keepAliveCountdownMs: 2 * 60_000,
  keepAliveSafetyMarginMs: 5_000,
  requestTimeoutMs: 15_000,
};

/**
 * Default names of the JS-readable cookies the backend sets alongside its httpOnly
 * token cookies. `hasRefreshToken`'s presence is what tells the client a dead/absent
 * access token is still recoverable — i.e. the user logged in at some point and never
 * logged out. `accessTokenExpiry` carries the access token's expiry as epoch
 * milliseconds; a backend that never sets it loses nothing, the layer simply falls back
 * to the `refreshAfter` of the last login/refresh it saw. Override through
 * `IdentityOptions.cookies`.
 */
export const defaultIdentityCookieNames = {
  hasAccessToken: "has_acc_tkn",
  hasRefreshToken: "has_rfrsh_tkn",
  accessTokenExpiry: "acc_tkn_exp",
} as const;

export interface IdentityCookieNames {
  hasAccessToken: string
  hasRefreshToken: string
  /**
   * The access token's expiry as epoch milliseconds. Read first — ahead of the in-memory
   * `refreshAfter` — so a page load with a live token schedules its renewal instead of
   * renewing at once, and re-read right before a timer refresh so a tab whose token
   * another tab already renewed reschedules instead of renewing again.
   */
  accessTokenExpiry: string
}

/**
 * Everything the identity blocks need from the app, as plain values the app builds and
 * passes in. Tier 0: no Nuxt import, so it works in a unit spec, a worker or a non-Nuxt
 * project. Only `api` is required.
 *
 * ```ts
 * const options = resolveIdentityOptions({
 *   api: { ...makeIdentityApiClient(baseUrl), fetchUser },
 * });
 * ```
 */
export interface IdentityOptions<TUser = IdentityUser> {
  /**
   * The instance's name, `"identity"` by default. Every per-app key (the session memo, the cookie
   * ref memo, the `useState` key, the Nuxt app property, the lock) derives from it, so two
   * instances with different names share nothing. See `session/instanceKeys.ts`.
   */
  name?: string

  /** The app's {@link IdentityApi}, a plain object: how the app talks to its backend. */
  api: IdentityApi<TUser>

  /** The optional {@link IdentityChallengeApi} for MFA / step-up flows. */
  challengeApi?: IdentityChallengeApi

  /** The optional passkey API. An app that never enables passkeys omits it. */
  passkeyApi?: IdentityPasskeyApi

  /**
   * The browser half of the passkey ceremony.
   *
   * The app builds this from `#layers/director-identity/transports/passkey`, rather than the
   * layer importing it: `<layer>/app/**` joins the consuming app's TypeScript program, so an
   * import in here would put `@simplewebauthn/browser` in front of every consumer.
   */
  passkeyCeremony?: PasskeyCeremony

  /** Timing overrides, merged over `defaultIdentityTiming`. */
  timing?: Partial<IdentityTimingConfig>

  /** Cookie name overrides, merged over `defaultIdentityCookieNames`. */
  cookies?: Partial<IdentityCookieNames>

  /** How to read permissions off the app's user shape. */
  permissions?: IdentityPermissionsAdapter<TUser>

  /** Logger factory (one logger per scope); identity is silent without it. */
  logger?: (scope: string) => IdentityLogger

  /**
   * Opt in to keep-alive: the idle gate and the "are you still there?" dialog seam
   * (`useIdentityKeepAlive`). `true` takes the countdown, safety margin and idle threshold from
   * `timing`; an object overrides any of the three. Omitted, the instance builds no keep-alive:
   * idle never gates renewal and `useIdentityKeepAlive` throws.
   */
  keepAlive?: true | Partial<KeepAliveTiming>

  /** The cross-tab token exchange: the Web Lock's name and which lock manager to use. */
  crossTab?: {
    /**
     * Defaults to `identityLockName(name)`. Two instances that deliberately share one refresh
     * cookie must pass the same `lockName`, or they will not wait on each other.
     */
    lockName?: string
    /**
     * The lock manager. Omitted: the browser's `navigator.locks` when there is one.
     * `false`: no cross-tab lock, the exchange runs directly.
     */
    locks?: LockManagerLike | false
  }
}

/** {@link IdentityOptions} with every default applied; what the blocks are built from. */
export interface ResolvedIdentityOptions<TUser = IdentityUser> {
  /** The instance name; `"identity"` unless the app named it. */
  name: string
  api: IdentityApi<TUser>
  challengeApi: IdentityChallengeApi | undefined
  passkeyApi: IdentityPasskeyApi | undefined
  passkeyCeremony: PasskeyCeremony | undefined
  timing: IdentityTimingConfig
  cookies: IdentityCookieNames
  permissions: IdentityPermissionsAdapter<TUser> | undefined
  /** One logger per scope; the noop logger unless the app supplied one. */
  logger: (scope: string) => IdentityLogger
  /** The keep-alive timing, or `undefined` when the app did not opt in. */
  keepAlive: KeepAliveTiming | undefined
  crossTab: {
    lockName: string
    /**
     * `undefined` means "the browser's lock manager, if any", which is applied where the
     * assembly is built (`createIdentity`, via `browserLockManager()`), not here, because
     * resolving options reads no browser global. `false` means none.
     */
    locks: LockManagerLike | false | undefined
  }
}

/** Applies the defaults to {@link IdentityOptions}. Pure: it reads nothing but its argument. */
export function resolveIdentityOptions<TUser = IdentityUser>(options: IdentityOptions<TUser>): ResolvedIdentityOptions<TUser> {
  const name = assertIdentityName(options.name ?? defaultIdentityName);
  const timing = { ...defaultIdentityTiming, ...options.timing };
  return {
    name,
    api: options.api,
    challengeApi: options.challengeApi,
    passkeyApi: options.passkeyApi,
    passkeyCeremony: options.passkeyCeremony,
    timing,
    cookies: { ...defaultIdentityCookieNames, ...options.cookies },
    permissions: options.permissions,
    logger: options.logger ?? (() => noopIdentityLogger),
    keepAlive: options.keepAlive
      ? {
          keepAliveCountdownMs: timing.keepAliveCountdownMs,
          keepAliveSafetyMarginMs: timing.keepAliveSafetyMarginMs,
          idleAfterMs: timing.idleAfterMs,
          ...(options.keepAlive === true ? {} : options.keepAlive),
        }
      : undefined,
    crossTab: {
      lockName: options.crossTab?.lockName ?? identityLockName(name),
      locks: options.crossTab?.locks,
    },
  };
}
