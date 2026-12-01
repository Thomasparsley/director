import { LoginErrorResults, RefreshErrorResults } from "../errors/identityApiErrors";
import type { LoginErrorOnlyResult, LoginResult } from "../errors/identityApiErrors";
import { TokenRefreshFailedError } from "../errors/identityError";
import type { LoginCredentialsRequest } from "../types/api";
import type { IdentityTokenApi } from "../types/identityApi";
import type { IdentityUser } from "../types/user";
import { noopIdentityLogger } from "../utils/logger";

import { passThroughCrossTab } from "./crossTabExchange";
import type { CrossTabExchange, PeerView } from "./crossTabExchange";
import { classifyFetchUser } from "./fetchUserOutcome";
import type { IdentitySessionStore } from "./storeContract";
import { FetchUserOutcomes, SessionExpiredReasons, SessionRecoveryOutcomes, SessionStatuses } from "./types";
import type { FetchUserOutcome, SessionLogger, SessionRecoveryOutcome } from "./types";

export type LoginOutcome
  = | { readonly status: "OK" }
    | { readonly status: "ALREADY_AUTHORIZED" }
    | { readonly status: "MFA_REQUIRED", readonly challengeId: string, readonly mfaType: string };

export interface SessionServiceDeps<TUser = IdentityUser> {
  store: IdentitySessionStore<TUser>
  api: IdentityTokenApi
  /**
   * Fetches the currently-authenticated user (the `me` call). Injected so the
   * service stays free of any data-fetching internals and can be unit-tested
   * with a plain fake.
   *
   * Its failure code decides more than the message an app shows: see
   * `classifyFetchUser`, which reads `IsNotAuthorizedForUserData` as the API
   * answering "nobody" and anything else as no answer at all.
   */
  fetchUser: () => Promise<LoginResult<TUser>>
  logger?: SessionLogger
  /**
   * Default for `bootstrap`'s `canRecover` when the caller gives no hint. The Nuxt
   * wiring passes `() => import.meta.client` — only the browser holds the cookie
   * jar a rotated refresh token has to be written back into.
   */
  canRecoverByDefault?: () => boolean
  /**
   * Serialises token exchanges across the tabs of one browser profile. The default runs every
   * exchange as is, so a session without it behaves exactly as a single tab.
   *
   * `runExclusive` is not re-entrant: `refreshAccessToken` and `recoverFromRefreshToken` each
   * take it once and must never call one another (or themselves) from inside it.
   */
  crossTab?: CrossTabExchange
}

/**
 * The identity state machine. Owns every transition between anonymous /
 * authenticating / authenticated and the token lifecycle side of login,
 * refresh and logout. All effects (HTTP, user fetch, state) are injected, so
 * the flows are deterministic and testable without module mocking.
 */
export function createIdentitySession<TUser = IdentityUser>({
  store,
  api,
  fetchUser,
  logger = noopIdentityLogger,
  canRecoverByDefault = () => true,
  crossTab = passThroughCrossTab,
}: SessionServiceDeps<TUser>) {
  /**
   * Runs the "me" call and applies a success to the store, handing back the classified
   * outcome so a caller that cares *why* it failed — the bootstrap does; nobody else —
   * can still see it.
   */
  async function loadUser(): Promise<FetchUserOutcome<TUser>> {
    const outcome = classifyFetchUser(await fetchUser());

    if (outcome.status === FetchUserOutcomes.Ok) {
      store.setAuthenticated(outcome.user);
      logger.log("Authenticated user:", outcome.user);
      return outcome;
    }

    logger.error("Identity self query failed", outcome.error, `(${outcome.status})`);
    return outcome;
  }

  /**
   * Loads the current user into the store. Skips the network when no token
   * cookie is present unless `force` is set (used right after login, when the
   * server has just set the cookie but the reactive read may not reflect it).
   */
  async function fetchMe(force = false): Promise<LoginErrorOnlyResult> {
    if (!force && !store.hasAccessToken.value) {
      return { success: false, error: LoginErrorResults.IsNotAuthorizedForUserData };
    }

    const outcome = await loadUser();
    if (outcome.status !== FetchUserOutcomes.Ok) {
      // The failure travels whole: re-boxing the code here would drop the detail beside
      // it (a rate limit's `retryAfterSeconds`) on the floor. Only the classification is
      // stripped — every caller but the bootstrap wanted the code, not the taxonomy.
      const { status: _status, ...failure } = outcome;
      return failure;
    }

    return { success: true };
  }

  const refetchMe = () => fetchMe(true);

  /** Kept for the challenge flow: apply-token happens first, then load the user. */
  const authenticate = () => fetchMe(true);

  /**
   * Captures how to settle if this login attempt does not end authenticated. A
   * re-login from `expired` must land back on `expired`: that state keeps the user
   * for the form's prefill, and it is what the re-login dialog stays open on — one
   * mistyped password must not collapse it to `anonymous`.
   */
  function captureFailureSettler(): () => void {
    const previousStatus = store.status.value;
    const previousReason = store.expiredReason.value;
    if (previousStatus === SessionStatuses.Expired && previousReason) {
      return () => store.setExpired(previousReason);
    }
    return () => store.setAnonymous();
  }

  async function login(
    credentials: LoginCredentialsRequest,
  ): Promise<LoginResult<LoginOutcome>> {
    if (store.isAuthorized.value) {
      return { success: true, value: { status: "ALREADY_AUTHORIZED" } };
    }

    const settleFailure = captureFailureSettler();
    // Drop any dead token before authenticating — but only past the check above:
    // clearing while authorized would strand a live session with no marker cookie,
    // stopping renewal and tripping the next wake resync into a bogus expiry.
    store.clearToken();
    store.setAuthenticating();

    const loginResult = await api.sendLoginRequest(credentials);
    if (!loginResult.success) {
      settleFailure();
      return loginResult;
    }

    if (loginResult.value.status === "MFA_REQUIRED") {
      logger.log("Login requires MFA", loginResult.value.challengeId);
      // Credentials accepted but not yet authorized — the caller drives the MFA
      // dialog and completes via the challenge flow.
      settleFailure();
      return {
        success: true,
        value: {
          status: "MFA_REQUIRED",
          challengeId: loginResult.value.challengeId,
          mfaType: loginResult.value.mfaType,
        },
      };
    }

    store.applyExpiry(loginResult.value.refreshAfter);

    const authResult = await fetchMe(true);
    if (!authResult.success) {
      // A fresh session was established, so whatever came before no longer describes
      // reality — settle anonymous rather than back to a stale `expired`.
      store.setAnonymous();
      return authResult;
    }

    return { success: true, value: { status: "OK" } };
  }

  /** Best-effort server-side revoke; never rejects. */
  async function sendLogout(): Promise<void> {
    try {
      await api.sendLogoutRequest();
    }
    catch (error) {
      logger.warn("Logout request failed", error);
    }
  }

  /**
   * What one trip through the lock came to. `Retry` is the only one that asks for another trip.
   * `Rejected` carries the refusal so a caller can tell a `Stale` one (the server was told to
   * drop its cookies) from a `Missing` one (nothing is known to be wrong with the session).
   */
  type ExchangeOutcome
    = | { readonly status: "Adopted" }
      | { readonly status: "Refreshed" }
      | { readonly status: "Rejected", readonly refusal: RefreshErrorResults }
      | { readonly status: "Failed", readonly error: RefreshErrorResults }
      | { readonly status: "Retry" };

  /**
   * One exchange, run while holding the lock. On the `final` attempt a refusal is an answer; before
   * it, `Stale` and `Missing` ask for one more try. A `Stale` that ends the exchange awaits the
   * logout request here, still inside the lock, so the server deletes the dead `Domain=` cookie
   * before anything (a re-login in another tab) can set new ones. A `Missing` never logs out.
   */
  async function exchangeOnce(
    peer: PeerView,
    peerHelped: (peer: PeerView) => boolean,
    final: boolean,
  ): Promise<ExchangeOutcome> {
    if (peerHelped(peer)) {
      // A sibling tab spent the refresh token while this one queued; the jar already holds
      // the new expiry. Sending a request would rotate the token a second time.
      store.adoptSharedExpiry();
      logger.debug("Session already renewed by another tab");
      return { status: "Adopted" };
    }

    const result = await api.sendRefreshAccessTokenRequest();
    if (result.success) {
      store.applyExpiry(result.value.refreshAfter);
      return { status: "Refreshed" };
    }

    switch (result.error) {
      case RefreshErrorResults.Stale:
      case RefreshErrorResults.Missing:
        if (!final) {
          logger.debug(`Token refresh refused (${result.error}); retrying once`);
          return { status: "Retry" };
        }
        if (result.error === RefreshErrorResults.Stale) {
          await sendLogout();
        }
        return { status: "Rejected", refusal: result.error };
      case RefreshErrorResults.Unauthorized:
        return { status: "Rejected", refusal: result.error };
      default:
        return { status: "Failed", error: result.error };
    }
  }

  /**
   * Runs `exchangeOnce` as the profile's only exchange and, after a `Stale` or `Missing` refusal,
   * once more. The retry takes the lock again as a separate call (`runExclusive` is not
   * re-entrant) so tabs queued behind this one get their turn in between; if one of them renewed
   * the token meanwhile, the retry adopts instead of sending.
   */
  async function exchange(peerHelped: (peer: PeerView) => boolean): Promise<ExchangeOutcome> {
    const first = await crossTab.runExclusive(peer => exchangeOnce(peer, peerHelped, false));
    if (first.status !== "Retry") {
      return first;
    }
    return crossTab.runExclusive(peer => exchangeOnce(peer, peerHelped, true));
  }

  async function refreshAccessToken(): Promise<void> {
    const outcome = await exchange(peer => peer.refreshedByPeer());

    switch (outcome.status) {
      case "Adopted":
      case "Retry":
        return;
      case "Refreshed":
        logger.debug("Access token refreshed");
        return;
      case "Rejected":
        // The session is dead server-side and cannot self-renew. Drop the token
        // and mark the session `expired` (keeping the user for a re-login
        // prefill) rather than silently going anonymous — the token lifecycle
        // observes the cleared token and surfaces the re-login dialog.
        logger.warn(`Access token refresh rejected (${outcome.refusal}), session expired`);
        // A final `Missing` is the browser leaving the refresh cookie off, not the server ending the
        // session, so the markers stay (as on the recovery path) for a later attempt to use.
        if (outcome.refusal !== RefreshErrorResults.Missing) {
          store.clearToken();
        }
        store.setExpired(SessionExpiredReasons.RefreshRejected);
        return;
      case "Failed":
        logger.error("Failed to refresh access token", outcome.error);
        // Transient failure — throw so the refresh loop's retry/backoff engages.
        throw new TokenRefreshFailedError(outcome.error);
    }
  }

  /**
   * Ends the session server-side without touching local state.
   *
   * The idle keep-alive lapse needs this: unlike every other expiry reason, an idle
   * timeout fires while the server session is still perfectly alive. Without a revoke
   * the timeout would be cosmetic — the httpOnly tokens stay valid in the jar — while
   * dropping the local refresh marker would throw away a session the server never
   * ended, forcing a credential re-entry it never asked for.
   */
  async function revokeSession(): Promise<void> {
    await sendLogout();
    logger.log("Session revoked server-side");
  }

  async function logout(): Promise<void> {
    // Clear local auth state unconditionally: even if the server call fails the
    // user asked to log out, so the UI must not stay "logged in".
    await sendLogout();
    store.clearToken();
    store.setAnonymous();
    logger.log("User logged out");
  }

  let bootstrapPromise: Promise<void> | null = null;

  /**
   * Releases the single-flight latch so the next `bootstrap()`/`whenSettled()` runs a
   * fresh attempt. Used when an attempt settled nothing because the server could not
   * be reached — re-running is the whole point of leaving the session `unknown`.
   */
  function allowBootstrapRetry(): void {
    bootstrapPromise = null;
  }

  /**
   * The "stay logged in across a browser restart" path. With no access token but a refresh cookie
   * still in the jar, trade it for a fresh access token before asking who we are.
   *
   * Deliberately calls the API directly instead of `refreshAccessToken()`: a rejection here means
   * the long-lived session simply ran out, which is a plain logged-out state, not the `expired` one
   * that pops the re-login dialog at someone who was never in a live session to begin with.
   *
   * The three outcomes are distinct on purpose — `unreachable` is a network failure, not an answer,
   * and must not be read as "the session is over".
   *
   * Two callers: `bootstrap`, for the browser-restart path, and the token lifecycle's wake resync,
   * for a session whose access token died while the tab was suspended.
   */
  async function recoverFromRefreshToken(): Promise<SessionRecoveryOutcome> {
    logger.debug("No access token but a refresh cookie is present; recovering the session");

    const outcome = await exchange(peer => peer.recoveredByPeer());

    switch (outcome.status) {
      case "Adopted":
      case "Refreshed":
        // Adopted: another tab traded the refresh token while this one queued (or the access
        // cookie reappeared), so a usable token is in the jar and nothing was sent.
        return SessionRecoveryOutcomes.Recovered;
      case "Rejected":
        logger.log("Session recovery from the refresh token was rejected");
        if (outcome.refusal === RefreshErrorResults.Stale) {
          store.clearToken();
        }
        return SessionRecoveryOutcomes.Rejected;
      case "Failed":
        logger.warn("Could not reach the server to recover the session", outcome.error);
        return SessionRecoveryOutcomes.Unreachable;
      case "Retry":
        return SessionRecoveryOutcomes.Unreachable;
    }
  }

  async function runBootstrap(
    hasToken: boolean,
    settleAnonymousOnFailure: boolean,
    canRecover: boolean,
  ): Promise<void> {
    // We can load the user if we already hold an access token, or if we can trade a leftover
    // refresh cookie for one (the browser-restart path — client-only).
    if (!hasToken) {
      if (!canRecover || !store.hasRefreshToken.value) {
        store.setAnonymous();
        return;
      }

      const recovery = await recoverFromRefreshToken();
      if (recovery === SessionRecoveryOutcomes.Unreachable) {
        // The same safety net the SSR path gets: the refresh cookie is still there and
        // the session may well be alive — we just could not ask. Leave the session
        // `unknown` and let the next bootstrap() try again, rather than painting a
        // logged-out shell over a session that never ended.
        allowBootstrapRetry();
        return;
      }
      if (recovery === SessionRecoveryOutcomes.Rejected) {
        store.setAnonymous();
        return;
      }
    }

    const outcome = await loadUser();
    if (outcome.status === FetchUserOutcomes.Ok) {
      return;
    }

    // A token the API *rejected* is an answer, and the answer is "logged out" — so it
    // settles here even on the server, where `settleAnonymousOnFailure` is off. That
    // flag guards only the other failure: no answer came back at all, which during SSR
    // means the backend was unreachable and the client should retry rather than
    // inherit a verdict nobody reached.
    if (outcome.status === FetchUserOutcomes.Rejected || settleAnonymousOnFailure) {
      store.setAnonymous();
      return;
    }

    // Nothing was learned and nothing was settled, so the single-flight latch must not
    // hold the non-answer — the next `bootstrap()`/`whenSettled()` gets to ask again.
    allowBootstrapRetry();
  }

  /**
   * Resolves the initial session exactly once. On the server the caller passes
   * the incoming cookie's presence and `settleAnonymousOnFailure: false`, so a
   * transient SSR fetch failure leaves the session `unknown` and the client
   * bootstraps again. On the client it defaults to the store's cookie and does
   * settle. Single-flight so the plugin and any guard that races it share one
   * `me` round-trip (avoids a double-bootstrap between plugin + middleware).
   *
   * `canRecover` gates the refresh-token exchange. It is off during SSR: only the browser holds
   * the cookie jar the rotated token has to be written back into.
   */
  function bootstrap(opts?: {
    hasToken?: boolean
    settleAnonymousOnFailure?: boolean
    canRecover?: boolean
  }): Promise<void> {
    bootstrapPromise ??= runBootstrap(
      opts?.hasToken ?? store.hasAccessToken.value,
      opts?.settleAnonymousOnFailure ?? true,
      opts?.canRecover ?? canRecoverByDefault(),
    );
    return bootstrapPromise;
  }

  /**
   * Resolves once the session is no longer `unknown`. Route guards await this so
   * they never decide against an unsettled session (e.g. on a client-only route
   * whose bootstrap is still in flight).
   */
  function whenSettled(): Promise<void> {
    if (store.status.value !== SessionStatuses.Unknown) {
      return Promise.resolve();
    }
    return bootstrap();
  }

  return {
    isAuthorized: store.isAuthorized,
    user: store.user,
    status: store.status,
    fetchMe,
    refetchMe,
    authenticate,
    login,
    refreshAccessToken,
    recoverFromRefreshToken,
    logout,
    revokeSession,
    bootstrap,
    whenSettled,
  };
}
