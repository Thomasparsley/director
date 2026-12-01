/**
 * The session blocks (tier 0): the state machine, the token lifecycle, the keep-alive controller,
 * the store contract and its three token adapters. No Nuxt import, so every block here runs in a
 * unit spec, a worker or a non-Nuxt project. The Nuxt-bound assembly is `./nuxt`.
 */

export { createAuthRecovery } from "../session/authRecovery";
export type { AuthRecoveryDeps } from "../session/authRecovery";

export { planSsrSession } from "../session/bootstrapPlan";
export type { SsrSessionDecision, SsrSessionSignals } from "../session/bootstrapPlan";

export { browserLockManager, createCrossTabExchange, identityLockName } from "../session/crossTabExchange";
export type { CrossTabExchange, CrossTabExchangeDeps, LockManagerLike, PeerView } from "../session/crossTabExchange";

export { createKeepAliveController } from "../session/keepAliveController";
export type { KeepAliveControllerConfig, KeepAliveControllerDeps } from "../session/keepAliveController";

export { createReloginCoordinator } from "../session/reloginCoordinator";
export type { ReloginCoordinator, ReloginHandler } from "../session/reloginCoordinator";

export { createIdentitySession } from "../session/sessionService";
export type { LoginOutcome, SessionServiceDeps } from "../session/sessionService";

export { createSessionState } from "../session/sessionState";
export type { IdentitySessionState } from "../session/sessionState";

export { createIdentitySessionStore } from "../session/identitySessionStore";
export type { CreateIdentitySessionStoreOptions } from "../session/identitySessionStore";

export { createCookieMarkerTokens, createInMemoryTokens, createWebStorageTokens } from "../session/tokenAdapters";
export type {
  BearerTokens,
  BearerTokenUpdate,
  CookieMarkerTokensOptions,
  TokenStorage,
  WebStorageTokenKeys,
  WebStorageTokensOptions,
} from "../session/tokenAdapters";

export { createTokenLifecycle } from "../session/tokenLifecycle";
export type { TokenLifecycleConfig, TokenLifecycleDeps } from "../session/tokenLifecycle";

export { parseAccessTokenCookie, readJarCookie } from "../core/cookieValue";

// The contract and session types.
export type { AccessTokenView, CookieJarPort, IdentitySessionStore, IdentityTokens } from "../session/storeContract";
export type {
  AuthRecovery,
  IdentityInstance,
  IdentityKeepAliveHost,
  IdentityParts,
  IdentitySession,
  IdentityTokenLifecycle,
} from "../session/identityInstance";
export type {
  FetchUserOutcome,
  SessionExpiredReason,
  SessionLogger,
  SessionRecoveryOutcome,
  SessionState,
  SessionStatus,
} from "../session/types";
export type { IdentityUser } from "../types/user";

// The two vocabularies an app compares against (`session.status === SessionStatuses.Expired`,
// a re-login handler's `reason`). Values, because the types alone cannot be compared with.
export { SessionExpiredReasons, SessionStatuses } from "../session/types";
