import { useNuxtApp } from "#app";

import type { ResolvedIdentityOptions } from "../config";
import { createAuthRecovery } from "../session/authRecovery";
import { createIdentityInstance } from "../session/identityInstance";
import { identityKeys } from "../session/instanceKeys";
import type { IdentityInstance, IdentityTokenLifecycle } from "../session/identityInstance";
import { createKeepAliveHost, openKeepAliveGate } from "../session/keepAliveHost";
import { createReloginCoordinator } from "../session/reloginCoordinator";
import { SessionExpiredReasons } from "../session/types";
import type { SessionExpiredReason } from "../session/types";
import type { IdentityUser } from "../types/user";

import { bindLifecycleToAuthorization } from "./bindLifecycleToAuthorization";
import { bindWakeSignals } from "./bindWakeSignals";
import { createIdentityPermissions } from "./createIdentityPermissions";
import { createNuxtSessionStore } from "./createNuxtSessionStore";
import { useIdentityAuthentication } from "./useIdentityAuthentication";
import { useIdentityTokenLifecycle } from "./useIdentityTokenLifecycle";

/**
 * The preset (tier 2): builds the Nuxt-bound blocks from the app's resolved options and
 * assembles them with {@link createIdentityInstance}.
 *
 * **Call this once per instance name per Nuxt app. The plugin does, and shares the result via
 * `$identityInstance` (the default name) or `$identityInstance:<name>`; app code wants
 * `useIdentity(name?)` instead.** An app may build several instances with different
 * `options.name`s: every per-app key derives from the name (`session/instanceKeys.ts`), so they
 * share no state, cookie ref, memo or lock. Two instances that deliberately share one refresh
 * cookie must pass the same `crossTab.lockName`.
 *
 * What it builds, and what it leaves out:
 *
 * - The store, the session, the permissions and the token lifecycle, always.
 * - The keep-alive host only when `options.keepAlive` is set. Without it idle never gates
 *   renewal, and `useIdentityKeepAlive` throws.
 * - A re-login coordinator, always. Auth recovery and the default expiry handler prompt through
 *   it. With no handler registered (`useIdentityRelogin`) it declines, so an expired session is
 *   settled with a bare local logout, as it always was.
 * - The cross-tab lock: `crossTab.locks` of `undefined` means the browser's lock manager, which
 *   `useIdentityAuthentication` resolves with `browserLockManager()`; `false` means none.
 * - On the client, the wake-signal listeners and the authorization watcher
 *   (`bindWakeSignals`, `bindLifecycleToAuthorization`). A tier-0 assembly with
 *   `createIdentityInstance` binds nothing and calls those itself.
 *
 * It is not a getter: each call builds a fresh token lifecycle (a refresh timer plus the wake
 * listeners on `document`/`window`) and a watch that resumes that timer immediately. None of it
 * is inside a component scope, so a second instance of the SAME name would not merely duplicate
 * the refresh loop: it would keep duplicating it for the life of the page. The dev guard turns
 * that from a rule someone has to remember into one they get told about. It fires on a duplicate
 * name only; a differently named instance is a different instance.
 */
export function createIdentity<TUser = IdentityUser>(options: ResolvedIdentityOptions<TUser>): IdentityInstance<TUser> {
  const { name } = options;
  const keys = identityKeys(name);
  if (import.meta.dev && (useNuxtApp() as Record<string, unknown>)[keys.instanceKey]) {
    console.warn(
      `[identity] createIdentity() was called on an app that already has an instance named "${name}". `
      + "Every call builds another refresh timer and another set of wake listeners, "
      + "and nothing disposes them. Use useIdentity() to read the existing instance, "
      + "or give this one its own `name`.",
    );
  }

  const store = createNuxtSessionStore<TUser>({ cookieNames: options.cookies, name });
  const session = useIdentityAuthentication<TUser>({
    api: options.api,
    logger: options.logger("Identity:Auth"),
    store,
    crossTab: options.crossTab,
    name,
  });
  const relogin = createReloginCoordinator();

  // The lifecycle is built from the gate and the host from the lifecycle; the host reaches it
  // lazily, so neither needs the other at construction.
  // eslint-disable-next-line prefer-const -- assigned once the lifecycle exists; read only later
  let lifecycle: IdentityTokenLifecycle;
  const built = options.keepAlive
    ? createKeepAliveHost({
        timing: options.keepAlive,
        logger: options.logger("Identity:KeepAlive"),
        expiresAtMs: store.expiresAtMs,
        refresh: () => lifecycle.refreshNow(),
        /**
         * Authorization drops first so the UI and the token lifecycle react immediately; an idle
         * lapse then revokes server-side before the local tokens go, because that is the one
         * expiry reason whose session is still alive at the backend.
         */
        expireSession: async (reason: SessionExpiredReason) => {
          store.setExpired(reason);
          if (reason === SessionExpiredReasons.IdleTimeout) {
            await session.revokeSession();
          }
          store.clearToken();
        },
      })
    : undefined;
  const gate = built?.gate ?? openKeepAliveGate;

  lifecycle = useIdentityTokenLifecycle({
    store,
    timing: options.timing,
    logger: options.logger("Identity:TokenLifecycle"),
    refresh: session.refreshAccessToken,
    recoverSession: session.recoverFromRefreshToken,
    shouldRenew: gate.shouldRenew,
    onIdleRefreshDue: gate.onIdleRefreshDue,
    onExpired: (reason) => {
      if (gate.handleExpired(reason)) {
        return;
      }
      // No keep-alive dialog took it: ask the re-login seam. Authorization drops first, as on
      // the keep-alive path, so the dialog and the status see the expiry and its reason.
      // Declined (nothing registered, or the user gave up) is the bare local logout.
      store.setExpired(reason);
      void relogin.prompt(reason).then((restored) => {
        if (!restored) {
          store.clearToken();
          store.setAnonymous();
        }
      });
    },
  });

  // Transport-level auth recovery: the app wires `recoverAuth` into its data layer's
  // auth-error hook (e.g. a 401 interceptor or a GraphQL auth exchange). See
  // createAuthRecovery for the full contract.
  const authRecovery = createAuthRecovery({
    getStatus: () => store.status.value,
    isAuthorized: () => store.isAuthorized.value,
    refresh: () => lifecycle.refreshNow(),
    promptRelogin: () => relogin.prompt(SessionExpiredReasons.AuthError),
  });

  const instance = createIdentityInstance<TUser>({
    store,
    session,
    lifecycle,
    // The permission walkers read the app's own user shape through the adapter.
    permissions: createIdentityPermissions<TUser>(
      store.user,
      store.isAuthorized,
      options.permissions,
    ),
    keepAlive: built?.host,
    relogin,
    authRecovery,
  });

  if (import.meta.client) {
    bindWakeSignals(lifecycle, { document, window });
    bindLifecycleToAuthorization(instance);
  }

  return instance;
}
