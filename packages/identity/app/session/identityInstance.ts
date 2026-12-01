/**
 * The identity instance, assembled from parts.
 *
 * `createIdentityInstance(parts)` is the one explicit assembly: it takes the blocks an app (or
 * the Nuxt preset, `createIdentity`) built and returns the surface app code reads. It builds
 * nothing of its own that has a side effect: no timer, no listener, no watcher. Binding the
 * lifecycle to the page (`bindWakeSignals`, `bindLifecycleToAuthorization`) is a separate step,
 * so an instance assembled without a lifecycle leaves nothing behind.
 *
 * Tier 0: no Nuxt, no browser global. It runs in a unit spec from fakes.
 */
import { computed } from "vue";
import type { Ref } from "vue";

import { createIdentityPermissions } from "../core/permissionGroup";
import type { IdentityUser } from "../types/user";

import type { createAuthRecovery } from "./authRecovery";
import type { CrossTabExchange } from "./crossTabExchange";
import type { IdentityKeepAliveHost } from "./keepAliveHost";
import type { ReloginCoordinator } from "./reloginCoordinator";
import type { createIdentitySession } from "./sessionService";
import type { IdentitySessionStore } from "./storeContract";
import type { createTokenLifecycle } from "./tokenLifecycle";
import { SessionStatuses } from "./types";

export type IdentitySession<TUser = IdentityUser> = ReturnType<typeof createIdentitySession<TUser>>;
export type IdentityTokenLifecycle = ReturnType<typeof createTokenLifecycle>;
export type AuthRecovery = ReturnType<typeof createAuthRecovery>;
export type IdentityPermissions = ReturnType<typeof createIdentityPermissions>;
export type { IdentityKeepAliveHost } from "./keepAliveHost";

export interface IdentityParts<TUser = IdentityUser> {
  store: IdentitySessionStore<TUser>
  session: IdentitySession<TUser>
  /**
   * The exchange the session was built with. `createIdentityInstance` does not read it (the
   * session already holds it); it is here so the parts list says what the assembly consists of.
   */
  crossTab?: CrossTabExchange
  /** Without one the instance has no renewal timer to drive and `session.lifecycle` is `undefined`. */
  lifecycle?: IdentityTokenLifecycle
  /** Without one the permission group answers from the store's user with no adapter. */
  permissions?: IdentityPermissions
  /** Opt-in. Without it `session.keepAlive` is `undefined` and `useIdentityKeepAlive` throws. */
  keepAlive?: IdentityKeepAliveHost
  relogin: ReloginCoordinator
  /** Without one `session.recoverAuth` settles at once and recovers nothing. */
  authRecovery?: AuthRecovery
}

/**
 * The surface app code reads, grouped by question: who is asking (`viewer`), what they may do
 * (`permissions`), how the answer is reached and kept (`session`), and the two verbs a person
 * performs (`login`, `logout`).
 *
 * Call sites destructure out of a group (`useIdentity().permissions`) rather than holding the
 * group object, because in a component they must: Vue unwraps only top-level refs from
 * `<script setup>`, so `permissions.hasFullAccess` reaching a template would render the ref.
 */
export interface IdentityInstance<TUser = IdentityUser> {
  /** Who is asking. */
  viewer: {
    user: Readonly<Ref<TUser | undefined>>
    isAuthorized: Readonly<Ref<boolean>>
    /**
     * `isAuthorized` answers `false` for both "no" and "not known yet". Chrome that renders a
     * logged-out state must branch on three states, not two, and hold a neutral placeholder
     * until this turns true.
     */
    isSessionSettled: Readonly<Ref<boolean>>
  }
  /** What they are allowed to do. */
  permissions: IdentityPermissions
  /** The state machine and its seams. Plugins, route guards and the dialog components use it. */
  session: {
    status: IdentitySession<TUser>["status"]
    expiredReason: IdentitySessionStore<TUser>["expiredReason"]
    isSettled: Readonly<Ref<boolean>>
    bootstrap: IdentitySession<TUser>["bootstrap"]
    whenSettled: IdentitySession<TUser>["whenSettled"]
    fetchMe: IdentitySession<TUser>["fetchMe"]
    refetchMe: IdentitySession<TUser>["refetchMe"]
    /** Wire this into the data layer's auth-error hook; see `createAuthRecovery`. */
    recoverAuth: () => Promise<void>
    /** Where a component registers its re-login prompt (see `useIdentityRelogin`). */
    relogin: ReloginCoordinator
    /** The keep-alive host, when the instance was built with keep-alive. */
    keepAlive: IdentityKeepAliveHost | undefined
    /** The renewal timer, when the instance has one (see `bindLifecycleToAuthorization`). */
    lifecycle: IdentityTokenLifecycle | undefined
    /**
     * The two calls that take up a login the app completed itself (a passkey assertion posted to
     * its own endpoint, SSO, a magic link): tell the session when the new token expires, then
     * load the user. `createPasskeyClient({ identity })` uses it; a narrow member on purpose, so
     * the instance does not hand out the whole store or the whole session service.
     */
    adopt: {
      applyExpiry: IdentitySessionStore<TUser>["applyExpiry"]
      authenticate: IdentitySession<TUser>["authenticate"]
    }
  }
  // Deliberately not inside `session`: these are the verbs a person performs, and
  // `identity.login(...)` is what that reads like.
  login: IdentitySession<TUser>["login"]
  logout: IdentitySession<TUser>["logout"]
}

export function createIdentityInstance<TUser = IdentityUser>(parts: IdentityParts<TUser>): IdentityInstance<TUser> {
  const { store, session } = parts;
  const isSessionSettled = computed(() => store.status.value !== SessionStatuses.Unknown);

  return {
    viewer: {
      user: store.user,
      isAuthorized: store.isAuthorized,
      isSessionSettled,
    },
    permissions: parts.permissions ?? createIdentityPermissions(
      store.user as Readonly<Ref<IdentityUser | undefined>>,
      store.isAuthorized,
      undefined,
    ),
    session: {
      status: session.status,
      expiredReason: store.expiredReason,
      isSettled: isSessionSettled,
      bootstrap: session.bootstrap,
      whenSettled: session.whenSettled,
      fetchMe: session.fetchMe,
      refetchMe: session.refetchMe,
      recoverAuth: parts.authRecovery?.recoverAuth ?? (() => Promise.resolve()),
      relogin: parts.relogin,
      keepAlive: parts.keepAlive,
      lifecycle: parts.lifecycle,
      adopt: {
        applyExpiry: store.applyExpiry,
        authenticate: session.authenticate,
      },
    },
    login: session.login,
    logout: session.logout,
  };
}
