import { createApp, defineComponent, h } from "vue";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";

import { cookieSeeds, resetNuxtAppStub, useNuxtApp, useState } from "../../test/nuxtApp";
import { defaultIdentityCookieNames, resolveIdentityOptions } from "../config";
import type { IdentityOptions } from "../config";
import { IdentityInstanceMissingError } from "../errors/identityError";
import { makeFakeLock } from "../session/__testing__/crossTabDoubles";
import type { LockManagerLike } from "../session/crossTabExchange";
import type { IdentityInstance } from "../session/identityInstance";
import { SessionStatuses } from "../session/types";
import type { IdentityApi } from "../types/identityApi";
import type { IdentityUser } from "../types/user";

import { createIdentity } from "./createIdentity";
import { createNuxtSessionStore } from "./createNuxtSessionStore";
import { provideIdentity } from "./provideIdentity";
import { useIdentity } from "./useIdentity";
import { useIdentityKeepAlive } from "./useIdentityKeepAlive";
import { useIdentityRelogin } from "./useIdentityRelogin";

const defaults = defaultIdentityCookieNames;
const bearerCookies = { hasAccessToken: "b_acc", hasRefreshToken: "b_ref", accessTokenExpiry: "b_exp" };
const secondCookies = { hasAccessToken: "s_acc", hasRefreshToken: "s_ref", accessTokenExpiry: "s_exp" };

const aUser = { name: "a" } as IdentityUser;

function makeApi<TUser = IdentityUser>(user?: TUser) {
  return {
    sendLoginRequest: vi.fn(),
    sendRefreshAccessTokenRequest: vi.fn().mockResolvedValue({
      success: true,
      value: { refreshAfter: new Date(Date.now() + 10 * 60_000).toISOString() },
    }),
    sendLogoutRequest: vi.fn().mockResolvedValue(undefined),
    fetchUser: vi.fn().mockResolvedValue({ success: true, value: user ?? aUser }),
  } as unknown as IdentityApi<TUser> & { [K in keyof IdentityApi]: ReturnType<typeof vi.fn> };
}

function build<TUser = IdentityUser>(options: Partial<IdentityOptions<TUser>> & { api?: IdentityApi<TUser> } = {}) {
  return createIdentity<TUser>(resolveIdentityOptions<TUser>({
    api: makeApi<TUser>(),
    crossTab: { locks: false },
    ...options,
  }));
}

function app(): Record<string, unknown> {
  return useNuxtApp();
}

/** `navigator.locks` keyed by name: each name is its own queue, as the real one is. */
function lockManagerByName() {
  const queues = new Map<string, ReturnType<typeof makeFakeLock>>();
  const manager: LockManagerLike = {
    request: (name, callback) => {
      let queue = queues.get(name);
      if (!queue) {
        queue = makeFakeLock();
        queues.set(name, queue);
      }
      return queue.request(name, callback);
    },
  };
  return { manager, names: () => [...queues.keys()] };
}

/** Our own warnings: Vue warns too (a lifecycle hook with no active scope), and those are not ours. */
function identityWarnings(warn: { mock: { calls: unknown[][] } }): string[] {
  return warn.mock.calls.map(call => String(call[0])).filter(message => message.startsWith("[identity]"));
}

/** Mounts `setup` as the root component of a real Vue app, so provide/inject have a context. */
function inComponent<T>(setup: () => T): T {
  let result!: T;
  const Child = defineComponent({
    setup() {
      result = setup();
      return () => null;
    },
  });
  createApp(defineComponent({ setup: () => () => h(Child) })).mount(document.createElement("div"));
  return result;
}

describe("named identity instances", () => {
  beforeEach(() => resetNuxtAppStub());
  afterEach(() => vi.restoreAllMocks());

  describe("the default name keeps today's keys, byte for byte", () => {
    it("keeps the session state under useState(\"identity-session\") and the cookie refs under $__identityCookieRefs", () => {
      const identity = build();

      // The state key is the SSR payload key: the layer's store and a bare `useState` of today's
      // key see the same ref.
      useState<{ status: string }>("identity-session").value.status = SessionStatuses.Anonymous;
      expect(identity.session.status.value).toBe(SessionStatuses.Anonymous);

      const refs = app().$__identityCookieRefs as Record<string, unknown>;
      expect(Object.keys(refs).sort()).toEqual(Object.values(defaults).sort());
    });

    it("memoises the session service under $__identitySession", () => {
      build();

      expect(app().$__identitySession).toBeDefined();
      expect(Object.keys(app()).filter(key => key.startsWith("$__identity:"))).toEqual([]);
    });

    it("leaves exactly the keys the layer has always left on the Nuxt app", () => {
      build();

      expect(Object.keys(app()).sort()).toEqual(["$__identityCookieRefs", "$__identitySession"]);
    });

    it("takes its lock under identityLockName(), as before", async () => {
      cookieSeeds[defaults.hasRefreshToken] = "true";
      const locks = lockManagerByName();
      const identity = build({ crossTab: { locks: locks.manager } });

      await identity.session.lifecycle!.refreshNow();

      expect(locks.names()).toEqual(["directorkit.identity:identity:token-exchange"]);
    });

    it("is found by useIdentity() on the Nuxt app under $identityInstance, as before", () => {
      const identity = build();
      app().$identityInstance = identity;

      expect(useIdentity()).toBe(identity);
    });
  });

  describe("a named instance derives every key from its name", () => {
    it("keeps its state under useState(\"identity-session:<name>\")", () => {
      const identity = build({ name: "bearer", cookies: bearerCookies });

      useState<{ status: string }>("identity-session:bearer").value.status = SessionStatuses.Anonymous;

      expect(identity.session.status.value).toBe(SessionStatuses.Anonymous);
      // The default state key was never created.
      expect(useState<{ status: string } | undefined>("identity-session").value).toBeUndefined();
    });

    it("memoises the session service and each cookie ref under $__identity:<name>:...", () => {
      build({ name: "bearer", cookies: bearerCookies });

      expect(Object.keys(app()).sort()).toEqual([
        "$__identity:bearer:cookie:b_acc",
        "$__identity:bearer:cookie:b_exp",
        "$__identity:bearer:cookie:b_ref",
        "$__identity:bearer:session",
      ]);
    });

    it("takes its lock under identityLockName(<name>) unless crossTab.lockName says otherwise", async () => {
      cookieSeeds[defaults.hasRefreshToken] = "true";
      const locks = lockManagerByName();
      const named = build({ name: "bearer", crossTab: { locks: locks.manager } });
      await named.session.lifecycle!.refreshNow();

      const overridden = build({ name: "other", crossTab: { locks: locks.manager, lockName: "shared-lock" } });
      await overridden.session.lifecycle!.refreshNow();

      expect(locks.names()).toEqual(["directorkit.identity:bearer:token-exchange", "shared-lock"]);
    });

    it("resolves to the name on the Nuxt app: $identityInstance:<name>", () => {
      const bearer = build({ name: "bearer", cookies: bearerCookies });
      app()["$identityInstance:bearer"] = bearer;

      expect(useIdentity("bearer")).toBe(bearer);
    });
  });

  describe("two instances side by side", () => {
    function pair() {
      const user = build();
      const bearer = build({ name: "bearer", cookies: bearerCookies });
      return { user, bearer };
    }

    it("share no state", () => {
      const { user, bearer } = pair();

      createNuxtSessionStore({ cookieNames: defaults }).setAuthenticated(aUser);

      expect(user.viewer.isAuthorized.value).toBe(true);
      expect(user.viewer.user.value).toEqual(aUser);
      expect(bearer.viewer.isAuthorized.value).toBe(false);
      expect(bearer.session.status.value).toBe(SessionStatuses.Unknown);

      createNuxtSessionStore({ cookieNames: bearerCookies, name: "bearer" }).setAnonymous();

      expect(bearer.session.status.value).toBe(SessionStatuses.Anonymous);
      expect(user.session.status.value).toBe(SessionStatuses.Authenticated);
    });

    it("share no cookie ref, even when they read the same cookie name", () => {
      build();
      build({ name: "twin" });
      const defaultRefs = app().$__identityCookieRefs as Record<string, unknown>;

      expect(app()[`$__identity:twin:cookie:${defaults.hasAccessToken}`]).toBeDefined();
      expect(app()[`$__identity:twin:cookie:${defaults.hasAccessToken}`]).not.toBe(defaultRefs[defaults.hasAccessToken]);
    });

    it("share no memo: each has its own session service", () => {
      pair();

      expect(app().$__identitySession).toBeDefined();
      expect(app()["$__identity:bearer:session"]).toBeDefined();
      expect(app()["$__identity:bearer:session"]).not.toBe(app().$__identitySession);
    });

    it("share no session service, so each keeps its own bootstrap single-flight", async () => {
      cookieSeeds[defaults.hasAccessToken] = "true";
      cookieSeeds[bearerCookies.hasAccessToken] = "true";
      const userApi = makeApi();
      const bearerApi = makeApi();
      const user = build({ api: userApi });
      const bearer = build({ name: "bearer", cookies: bearerCookies, api: bearerApi });

      await Promise.all([user.session.bootstrap(), bearer.session.bootstrap()]);

      expect(userApi.fetchUser).toHaveBeenCalledOnce();
      expect(bearerApi.fetchUser).toHaveBeenCalledOnce();
    });

    it("share no lock: a held exchange of one does not make the other wait", async () => {
      cookieSeeds[defaults.hasRefreshToken] = "true";
      cookieSeeds[bearerCookies.hasRefreshToken] = "true";
      const locks = lockManagerByName();
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const userApi = makeApi();
      userApi.sendRefreshAccessTokenRequest.mockImplementation(async () => {
        await held;
        return { success: true, value: { refreshAfter: new Date(Date.now() + 600_000).toISOString() } };
      });
      const bearerApi = makeApi();
      const user = build({ api: userApi, crossTab: { locks: locks.manager } });
      const bearer = build({ name: "bearer", cookies: bearerCookies, api: bearerApi, crossTab: { locks: locks.manager } });

      const slow = user.session.lifecycle!.refreshNow();
      await bearer.session.lifecycle!.refreshNow();

      // The bearer exchange finished while the user's still holds its lock.
      expect(bearerApi.sendRefreshAccessTokenRequest).toHaveBeenCalledOnce();
      expect(userApi.sendRefreshAccessTokenRequest).toHaveBeenCalledOnce();
      release();
      await slow;
      expect(locks.names().sort()).toEqual([
        "directorkit.identity:bearer:token-exchange",
        "directorkit.identity:identity:token-exchange",
      ]);
    });

    it("do share a lock when the app says so: the same crossTab.lockName serialises them", async () => {
      cookieSeeds[defaults.hasRefreshToken] = "true";
      cookieSeeds[bearerCookies.hasRefreshToken] = "true";
      const locks = lockManagerByName();
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const firstApi = makeApi();
      firstApi.sendRefreshAccessTokenRequest.mockImplementation(async () => {
        await held;
        return { success: true, value: { refreshAfter: new Date(Date.now() + 600_000).toISOString() } };
      });
      const secondApi = makeApi();
      const crossTab = { locks: locks.manager, lockName: "one-refresh-cookie" };
      const first = build({ api: firstApi, crossTab });
      const second = build({ name: "bearer", cookies: bearerCookies, api: secondApi, crossTab });

      const slow = first.session.lifecycle!.refreshNow();
      const queued = second.session.lifecycle!.refreshNow();
      await Promise.resolve();
      await Promise.resolve();

      expect(secondApi.sendRefreshAccessTokenRequest).not.toHaveBeenCalled();
      release();
      await Promise.all([slow, queued]);
      expect(secondApi.sendRefreshAccessTokenRequest).toHaveBeenCalled();
    });
  });

  describe("the duplicate-instance dev warning", () => {
    it("fires on a duplicate name", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      app().$identityInstance = build();

      build();

      expect(identityWarnings(warn)).toHaveLength(1);
      expect(identityWarnings(warn)[0]).toContain("\"identity\"");
    });

    it("fires on a duplicate named instance", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      app()["$identityInstance:bearer"] = build({ name: "bearer", cookies: bearerCookies });

      build({ name: "bearer", cookies: bearerCookies });

      expect(identityWarnings(warn)).toHaveLength(1);
      expect(identityWarnings(warn)[0]).toContain("\"bearer\"");
    });

    it("stays quiet for a differently named instance", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      app().$identityInstance = build();

      build({ name: "bearer", cookies: bearerCookies });
      app()["$identityInstance:bearer"] = build({ name: "second", cookies: secondCookies });

      expect(identityWarnings(warn)).toEqual([]);
    });
  });

  describe("useIdentity(name?)", () => {
    it("reads the named instance, and the unnamed call reads the default", () => {
      const user = build();
      const bearer = build({ name: "bearer", cookies: bearerCookies });
      app().$identityInstance = user;
      app()["$identityInstance:bearer"] = bearer;

      expect(useIdentity()).toBe(user);
      expect(useIdentity("identity")).toBe(user);
      expect(useIdentity("bearer")).toBe(bearer);
    });

    it("never falls back to the default instance for a name that is missing", () => {
      app().$identityInstance = build();

      expect(() => useIdentity("bearer")).toThrow(IdentityInstanceMissingError);
      expect(() => useIdentity("bearer")).toThrow(/"bearer"/);
    });

    it("prefers the provided instance in a descendant over the Nuxt app, which still answers outside the subtree", () => {
      const onApp = build();
      const provided = build({ name: "impersonation", cookies: bearerCookies });
      app()["$identityInstance:impersonation"] = onApp;
      let inside: unknown;
      let outside: unknown;

      const Inner = defineComponent({
        setup() {
          inside = useIdentity("impersonation");
          return () => null;
        },
      });
      const Provider = defineComponent({
        setup() {
          provideIdentity(provided, "impersonation");
          return () => h(Inner);
        },
      });
      const Outside = defineComponent({
        setup() {
          outside = useIdentity("impersonation");
          return () => null;
        },
      });
      createApp(defineComponent({ setup: () => () => [h(Provider), h(Outside)] })).mount(document.createElement("div"));

      expect(inside).toBe(provided);
      expect(outside).toBe(onApp);
    });

    it("provides nothing outside a component, and says so", () => {
      expect(provideIdentity(build())).toBe(false);
    });
  });

  describe("the optional name of the composables", () => {
    it("useIdentityRelogin(handler, name) registers with that instance's coordinator", () => {
      const user = build();
      const bearer = build({ name: "bearer", cookies: bearerCookies });
      app().$identityInstance = user;
      app()["$identityInstance:bearer"] = bearer;
      const handler = vi.fn().mockResolvedValue(true);

      inComponent(() => useIdentityRelogin(handler, "bearer"));

      return Promise.all([
        bearer.session.relogin.prompt("auth-error" as never).then(restored => expect(restored).toBe(true)),
        user.session.relogin.prompt("auth-error" as never).then(restored => expect(restored).toBe(false)),
      ]).then(() => expect(handler).toHaveBeenCalledOnce());
    });

    it("useIdentityKeepAlive(options, name) reads that instance's keep-alive host", () => {
      app().$identityInstance = build({ keepAlive: true });
      app()["$identityInstance:bearer"] = build({ name: "bearer", cookies: bearerCookies });

      expect(() => useIdentityKeepAlive({ openDialog: () => {}, closeDialog: () => {} }, "bearer"))
        .toThrow(/keep-alive/);
    });
  });

  describe("the user shape", () => {
    interface Admin { id: number, role: "admin" }
    interface Customer { email: string, plan: string }

    it("types two instances with different TUser shapes", () => {
      const admins = build<Admin>({ name: "admins", api: makeApi<Admin>() });
      const customers = build<Customer>({
        name: "customers",
        api: makeApi<Customer>(),
        permissions: { hasFullAccess: user => user.plan === "enterprise" },
      });
      const fallback = build();

      expectTypeOf(admins).toEqualTypeOf<IdentityInstance<Admin>>();
      expectTypeOf(customers).toEqualTypeOf<IdentityInstance<Customer>>();
      expectTypeOf(admins.viewer.user.value).toEqualTypeOf<Admin | undefined>();
      expectTypeOf(customers.viewer.user.value).toEqualTypeOf<Customer | undefined>();
      // The default binding is the app's `IdentityUser` augmentation.
      expectTypeOf(fallback).toEqualTypeOf<IdentityInstance<IdentityUser>>();
      const resolveDefault = () => useIdentity();
      expectTypeOf<ReturnType<typeof resolveDefault>>().toEqualTypeOf<IdentityInstance<IdentityUser>>();
      expectTypeOf(useIdentity<Admin>).returns.toEqualTypeOf<IdentityInstance<Admin>>();
      // @ts-expect-error a Customer is not an Admin
      expectTypeOf(customers).toEqualTypeOf<IdentityInstance<Admin>>();
    });

    it("carries each instance's own user at runtime", async () => {
      cookieSeeds[defaults.hasAccessToken] = "true";
      cookieSeeds[bearerCookies.hasAccessToken] = "true";
      const admin: Admin = { id: 1, role: "admin" };
      const customer: Customer = { email: "c@example.com", plan: "free" };
      const admins = build<Admin>({ api: makeApi(admin) });
      const customers = build<Customer>({ name: "customers", cookies: bearerCookies, api: makeApi(customer) });

      await Promise.all([admins.session.refetchMe(), customers.session.refetchMe()]);

      expect(admins.viewer.user.value).toEqual(admin);
      expect(customers.viewer.user.value).toEqual(customer);
    });
  });
});
