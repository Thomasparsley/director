import { describe, expect, it, vi } from "vitest";
import { ref } from "vue";

import { aUser, makeFakeApi } from "./__testing__/sessionDoubles";
import { createAuthRecovery } from "./authRecovery";
import { createIdentityInstance } from "./identityInstance";
import { createIdentitySessionStore } from "./identitySessionStore";
import { createKeepAliveHost, openKeepAliveGate } from "./keepAliveHost";
import { createReloginCoordinator } from "./reloginCoordinator";
import { createIdentitySession } from "./sessionService";
import { createSessionState } from "./sessionState";
import { createInMemoryTokens } from "./tokenAdapters";
import { SessionExpiredReasons, SessionStatuses } from "./types";

// An instance assembled from plain parts, with no Nuxt app anywhere: no `#app` stub, no cookie
// jar, no `useState`. The file under test imports nothing from Nuxt (see architecture.spec.ts).
function assemble() {
  const tokens = createInMemoryTokens();
  const store = createIdentitySessionStore({ state: createSessionState(), tokens });
  const api = makeFakeApi();
  const fetchUser = vi.fn().mockResolvedValue({ success: true, value: aUser });
  const session = createIdentitySession({
    store,
    api: api as unknown as Parameters<typeof createIdentitySession>[0]["api"],
    fetchUser,
  });
  const relogin = createReloginCoordinator();
  return { tokens, store, api, fetchUser, session, relogin };
}

describe("createIdentityInstance", () => {
  it("builds the surface from fakes, with no Nuxt app", async () => {
    const { tokens, store, session, relogin } = assemble();
    const instance = createIdentityInstance({ store, session, relogin });
    tokens.setTokens({ accessToken: "a", refreshToken: "r" });

    await instance.session.refetchMe();

    expect(Object.keys(instance).sort()).toEqual(["login", "logout", "permissions", "session", "viewer"]);
    expect(instance.viewer.user.value).toEqual(aUser);
    expect(instance.viewer.isAuthorized.value).toBe(true);
    expect(instance.viewer.isSessionSettled.value).toBe(true);
    expect(instance.session.status.value).toBe(SessionStatuses.Authenticated);
  });

  it("reports an unsettled session as unsettled, not as anonymous", () => {
    const { store, session, relogin } = assemble();
    store.setAuthenticating();
    const instance = createIdentityInstance({ store, session, relogin });

    expect(instance.viewer.isAuthorized.value).toBe(false);
  });

  it("builds nothing optional the parts did not carry", () => {
    const { store, session, relogin } = assemble();

    const instance = createIdentityInstance({ store, session, relogin });

    expect(instance.session.keepAlive).toBeUndefined();
    expect(instance.session.lifecycle).toBeUndefined();
    expect(instance.session.relogin).toBe(relogin);
  });

  it("carries the optional parts it was given, by identity", () => {
    const { store, session, relogin } = assemble();
    const lifecycle = { resume: vi.fn(), pause: vi.fn(), resync: vi.fn(), reschedule: vi.fn(), refreshNow: vi.fn(), isActive: false };
    const { host } = createKeepAliveHost({
      timing: { keepAliveCountdownMs: 1, keepAliveSafetyMarginMs: 1, idleAfterMs: 1 },
      expiresAtMs: store.expiresAtMs,
      refresh: () => Promise.resolve(),
      expireSession: () => Promise.resolve(),
    });

    const instance = createIdentityInstance({ store, session, relogin, lifecycle, keepAlive: host });

    expect(instance.session.lifecycle).toBe(lifecycle);
    expect(instance.session.keepAlive).toBe(host);
  });

  it("exposes only the two adoption calls, wired to the store and the session", () => {
    const { store, session, relogin } = assemble();

    const instance = createIdentityInstance({ store, session, relogin });

    expect(Object.keys(instance.session.adopt).sort()).toEqual(["applyExpiry", "authenticate"]);
    expect(instance.session.adopt.applyExpiry).toBe(store.applyExpiry);
    expect(instance.session.adopt.authenticate).toBe(session.authenticate);
  });

  it("answers permissions from the store's user with no adapter", () => {
    const { store, session, relogin } = assemble();
    const instance = createIdentityInstance({ store, session, relogin });

    expect(instance.permissions.hasFullAccess.value).toBe(false);
    expect(instance.permissions.hasPermission({ collection: undefined } as never)).toBe(false);
  });

  it("recoverAuth settles at once when the parts carry no auth recovery", async () => {
    const { store, session, relogin } = assemble();
    const instance = createIdentityInstance({ store, session, relogin });

    await expect(instance.session.recoverAuth()).resolves.toBeUndefined();
  });

  it("recoverAuth is the given auth recovery, prompting through the coordinator", async () => {
    const { store, session, relogin } = assemble();
    store.setAuthenticated(aUser);
    const handler = vi.fn().mockResolvedValue(true);
    relogin.register(handler);
    const instance = createIdentityInstance({
      store,
      session,
      relogin,
      authRecovery: createAuthRecovery({
        getStatus: () => store.status.value,
        // The refresh that could not rescue the session: still authorized -> no prompt.
        isAuthorized: () => false,
        refresh: () => Promise.resolve(),
        promptRelogin: () => relogin.prompt(SessionExpiredReasons.AuthError),
      }),
    });

    await instance.session.recoverAuth();

    expect(handler).toHaveBeenCalledWith(SessionExpiredReasons.AuthError);
  });
});

describe("an instance without keep-alive", () => {
  it("never lets idle gate renewal, and hands expiry to nobody", () => {
    expect(openKeepAliveGate.shouldRenew()).toBe(true);
    expect(openKeepAliveGate.handleExpired(SessionExpiredReasons.WakeExpired)).toBe(false);
  });
});

describe("the keep-alive host", () => {
  function host() {
    return createKeepAliveHost({
      timing: { keepAliveCountdownMs: 1, keepAliveSafetyMarginMs: 1, idleAfterMs: 1 },
      expiresAtMs: ref(null),
      refresh: () => Promise.resolve(),
      expireSession: () => Promise.resolve(),
    });
  }

  it("lets idle gate renewal only while a binding is attached and idle", () => {
    const { host: h, gate } = host();
    const isIdle = ref(false);
    const onIdleRefreshDue = vi.fn();
    const detach = h.attach({ isIdle: () => isIdle.value, onIdleRefreshDue, onExpired: vi.fn() });

    expect(gate.shouldRenew()).toBe(true);
    isIdle.value = true;
    expect(gate.shouldRenew()).toBe(false);
    gate.onIdleRefreshDue();
    expect(onIdleRefreshDue).toHaveBeenCalledOnce();

    detach();
    expect(gate.shouldRenew()).toBe(true);
  });

  it("hands an expiry to the attached binding, and to nobody once it is detached", () => {
    const { host: h, gate } = host();
    const onExpired = vi.fn();
    const detach = h.attach({ isIdle: () => false, onIdleRefreshDue: vi.fn(), onExpired });

    expect(gate.handleExpired(SessionExpiredReasons.IdleTimeout)).toBe(true);
    expect(onExpired).toHaveBeenCalledWith(SessionExpiredReasons.IdleTimeout);
    detach();
    expect(gate.handleExpired(SessionExpiredReasons.IdleTimeout)).toBe(false);
  });

  it("a stale detach does not remove a newer binding", () => {
    const { host: h, gate } = host();
    const detachOld = h.attach({ isIdle: () => false, onIdleRefreshDue: vi.fn(), onExpired: vi.fn() });
    const onExpired = vi.fn();
    h.attach({ isIdle: () => false, onIdleRefreshDue: vi.fn(), onExpired });

    detachOld();

    expect(gate.handleExpired(SessionExpiredReasons.IdleTimeout)).toBe(true);
    expect(onExpired).toHaveBeenCalledOnce();
  });
});
