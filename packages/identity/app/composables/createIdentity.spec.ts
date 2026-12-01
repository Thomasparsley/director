import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { deferredRefresh, resetNuxtAppStub } from "../../test/nuxtApp";
import { defaultIdentityCookieNames, resolveIdentityOptions } from "../config";
import type { IdentityOptions } from "../config";
import { RefreshErrorResults } from "../errors/identityApiErrors";
import { SessionStatuses } from "../session/types";
import type { IdentityApi } from "../types/identityApi";
import type { IdentityUser } from "../types/user";

import { createIdentity } from "./createIdentity";

const aUser = { name: "a" } as IdentityUser;
const names = defaultIdentityCookieNames;

function writeCookie(name: string, value: string): void {
  document.cookie = `${name}=${value}; Path=/`;
}

function expireJar(): void {
  for (const name of Object.values(names)) {
    document.cookie = `${name}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  }
}

/** Both views of the same markers: what the jar was seeded with and what the browser holds. */
function markTokens(options: { expiresInMs?: number, refresh?: boolean } = {}): void {
  writeCookie(names.hasAccessToken, "true");
  if (options.refresh) {
    writeCookie(names.hasRefreshToken, "true");
  }
  if (options.expiresInMs !== undefined) {
    writeCookie(names.accessTokenExpiry, String(Date.now() + options.expiresInMs));
  }
}

function makeApi(): { [K in keyof IdentityApi]: ReturnType<typeof vi.fn> } {
  return {
    sendLoginRequest: vi.fn(),
    sendRefreshAccessTokenRequest: vi.fn().mockResolvedValue({
      success: true,
      value: { refreshAfter: new Date(Date.now() + 10 * 60_000).toISOString() },
    }),
    sendLogoutRequest: vi.fn().mockResolvedValue({ success: true }),
    fetchUser: vi.fn().mockResolvedValue({ success: true, value: aUser }),
  };
}

function build(overrides: Partial<IdentityOptions> = {}, api = makeApi()) {
  const identity = createIdentity(resolveIdentityOptions({
    api: api as unknown as IdentityApi,
    crossTab: { locks: false },
    ...overrides,
  }));
  return { identity, api, lifecycle: identity.session.lifecycle! };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
}

describe("createIdentity", () => {
  beforeEach(() => {
    resetNuxtAppStub();
    // The browser's cookie jar is what a wake re-reads; the stub's refresh must not paper over it.
    deferredRefresh.enabled = true;
    expireJar();
  });
  afterEach(() => {
    expireJar();
    vi.unstubAllGlobals();
  });

  describe("without keep-alive (the default)", () => {
    it("builds no keep-alive host", () => {
      const { identity } = build();

      expect(identity.session.keepAlive).toBeUndefined();
      expect(identity.session.lifecycle).toBeDefined();
    });

    it("never lets idle gate renewal: a due renewal refreshes", async () => {
      markTokens({ expiresInMs: 30_000 });
      const { lifecycle, api } = build();

      lifecycle.resume();
      lifecycle.resync();
      await settle();

      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledOnce();
      lifecycle.pause();
    });

    it("settles an expiry with a bare local logout when nothing registered a re-login handler", async () => {
      markTokens();
      const { identity, lifecycle } = build();
      await identity.session.refetchMe();
      expect(identity.session.status.value).toBe(SessionStatuses.Authenticated);
      lifecycle.resume();

      expireJar();
      lifecycle.resync();
      await settle();

      expect(identity.session.status.value).toBe(SessionStatuses.Anonymous);
      expect(identity.viewer.user.value).toBeUndefined();
      lifecycle.pause();
    });

    it("prompts re-login through the coordinator on expiry, and logs out locally when declined", async () => {
      markTokens();
      const { identity, lifecycle } = build();
      const handler = vi.fn().mockResolvedValue(false);
      identity.session.relogin.register(handler);
      await identity.session.refetchMe();
      lifecycle.resume();

      expireJar();
      lifecycle.resync();
      await settle();

      expect(handler).toHaveBeenCalledWith("wake-expired");
      expect(identity.session.status.value).toBe(SessionStatuses.Anonymous);
      lifecycle.pause();
    });

    it("settles expired, with the reason, before the prompt is answered", async () => {
      markTokens();
      const { identity, lifecycle } = build();
      let release!: (restored: boolean) => void;
      identity.session.relogin.register(() => new Promise<boolean>((resolve) => {
        release = resolve;
      }));
      await identity.session.refetchMe();
      lifecycle.resume();

      expireJar();
      lifecycle.resync();
      await settle();

      expect(identity.session.status.value).toBe(SessionStatuses.Expired);
      expect(identity.session.expiredReason.value).toBe("wake-expired");
      release(false);
      await settle();
      expect(identity.session.status.value).toBe(SessionStatuses.Anonymous);
      lifecycle.pause();
    });

    it("leaves the handler to restore the session when it answers true", async () => {
      markTokens();
      const { identity, lifecycle } = build();
      identity.session.relogin.register(() => true);
      await identity.session.refetchMe();
      lifecycle.resume();

      expireJar();
      lifecycle.resync();
      await settle();

      // Not cleared: the handler that answered true owns signing the user back in.
      expect(identity.session.status.value).toBe(SessionStatuses.Expired);
      lifecycle.pause();
    });
  });

  describe("with keep-alive opted in", () => {
    it("builds the host, with the timing from options", () => {
      const { identity } = build({ keepAlive: { keepAliveCountdownMs: 7 } });

      expect(identity.session.keepAlive?.timing.keepAliveCountdownMs).toBe(7);
    });

    it("lets an idle attached binding gate renewal and takes the due renewal itself", async () => {
      markTokens({ expiresInMs: 30_000 });
      const { identity, lifecycle, api } = build({ keepAlive: true });
      const onIdleRefreshDue = vi.fn();
      identity.session.keepAlive!.attach({ isIdle: () => true, onIdleRefreshDue, onExpired: vi.fn() });

      lifecycle.resume();
      lifecycle.resync();
      await settle();

      expect(onIdleRefreshDue).toHaveBeenCalledOnce();
      expect(api.sendRefreshAccessTokenRequest).not.toHaveBeenCalled();
      lifecycle.pause();
    });

    it("hands an expiry to the attached binding instead of the re-login seam", async () => {
      markTokens();
      const { identity, lifecycle } = build({ keepAlive: true });
      const handler = vi.fn().mockResolvedValue(true);
      identity.session.relogin.register(handler);
      const onExpired = vi.fn();
      identity.session.keepAlive!.attach({ isIdle: () => false, onIdleRefreshDue: vi.fn(), onExpired });
      await identity.session.refetchMe();
      lifecycle.resume();

      expireJar();
      lifecycle.resync();
      await settle();

      expect(onExpired).toHaveBeenCalledWith("wake-expired");
      expect(handler).not.toHaveBeenCalled();
      lifecycle.pause();
    });
  });

  describe("auth recovery", () => {
    it("prompts re-login through the coordinator when a refresh cannot rescue the session", async () => {
      markTokens({ refresh: true });
      const api = makeApi();
      api.sendRefreshAccessTokenRequest.mockResolvedValue({ success: false, error: RefreshErrorResults.Unauthorized });
      const { identity } = build({}, api);
      const handler = vi.fn().mockResolvedValue(true);
      identity.session.relogin.register(handler);
      await identity.session.refetchMe();

      await identity.session.recoverAuth();

      expect(handler).toHaveBeenCalledWith("auth-error");
    });

    it("answers without a prompt when no handler is registered", async () => {
      markTokens({ refresh: true });
      const api = makeApi();
      api.sendRefreshAccessTokenRequest.mockResolvedValue({ success: false, error: RefreshErrorResults.Unauthorized });
      const { identity } = build({}, api);
      await identity.session.refetchMe();

      await expect(identity.session.recoverAuth()).resolves.toBeUndefined();
    });
  });

  // `resolveIdentityOptions` reads no browser global, so `crossTab.locks` stays `undefined`
  // ("the browser's lock manager") until the assembly applies `browserLockManager()`.
  describe("the cross-tab lock", () => {
    function stubLocks() {
      const request = vi.fn((_name: string, callback: () => Promise<unknown>) => callback());
      vi.stubGlobal("navigator", { locks: { request } });
      return request;
    }

    it("is the browser's lock manager when the options leave it undefined", async () => {
      const request = stubLocks();
      markTokens({ refresh: true });
      const resolved = resolveIdentityOptions({ api: makeApi() as unknown as IdentityApi });
      expect(resolved.crossTab.locks).toBeUndefined();
      const identity = createIdentity({ ...resolved });

      await identity.session.lifecycle!.refreshNow();

      expect(request).toHaveBeenCalledOnce();
      expect(request.mock.calls[0]![0]).toBe(resolved.crossTab.lockName);
    });

    it("is off when the options say false", async () => {
      const request = stubLocks();
      markTokens({ refresh: true });
      const { lifecycle, api } = build({ crossTab: { locks: false } });

      await lifecycle.refreshNow();

      expect(request).not.toHaveBeenCalled();
      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledOnce();
    });

    it("is the manager the options passed, not the browser's", async () => {
      const browser = stubLocks();
      const mine = { request: vi.fn((_name: string, callback: () => Promise<unknown>) => callback()) };
      markTokens({ refresh: true });
      const { lifecycle } = build({ crossTab: { locks: mine as never } });

      await lifecycle.refreshNow();

      expect(mine.request).toHaveBeenCalledOnce();
      expect(browser).not.toHaveBeenCalled();
    });
  });
});
