import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cookieSeeds, resetNuxtAppStub, useNuxtApp, useState } from "../../test/nuxtApp";
import { defaultIdentityCookieNames } from "../config";
import type { IdentityOptions } from "../config";
import { IdentityInstanceMissingError } from "../errors/identityError";
import { createInitialSessionState } from "../session/sessionState";
import { SessionStatuses } from "../session/types";
import type { IdentityApi } from "../types/identityApi";
import type { IdentityUser } from "../types/user";

import { defineIdentityPlugin } from "./defineIdentityPlugin";
import type { IdentityPluginOptions } from "./defineIdentityPlugin";
import { useIdentity } from "./useIdentity";

const defaults = defaultIdentityCookieNames;
const bearerCookies = { hasAccessToken: "b_acc", hasRefreshToken: "b_ref", accessTokenExpiry: "b_exp" };
const aUser = { name: "a" } as IdentityUser;

type Api = IdentityApi & { [K in keyof IdentityApi]: ReturnType<typeof vi.fn> };

function makeApi(): Api {
  return {
    sendLoginRequest: vi.fn(),
    sendRefreshAccessTokenRequest: vi.fn(),
    sendLogoutRequest: vi.fn().mockResolvedValue(undefined),
    fetchUser: vi.fn().mockResolvedValue({ success: true, value: aUser }),
  } as unknown as Api;
}

interface DefinedPlugin {
  name?: string
  enforce?: string
  dependsOn?: string[]
  parallel?: boolean
  setup: (nuxtApp: Record<string, unknown>) => Promise<{ provide: Record<string, unknown> }>
}

function makeHooks() {
  const callbacks: Array<() => void> = [];
  const hookOnce = vi.fn((_name: string, callback: () => void) => {
    callbacks.push(callback);
  });
  return { hookOnce, fire: () => callbacks.splice(0).forEach(callback => callback()) };
}

/**
 * Runs the plugin the way Nuxt does: `setup(nuxtApp)`, then each `provide` entry lands on the app
 * as `$<key>`. The client is the default render side; the server is switched on per spec.
 */
async function run(
  plugin: unknown,
  { server = false }: { server?: boolean } = {},
) {
  (globalThis as { __identityTestServer?: boolean }).__identityTestServer = server;
  const hooks = makeHooks();
  const nuxtApp = Object.assign(useNuxtApp(), { hooks: { hookOnce: hooks.hookOnce } });
  const { provide } = await (plugin as DefinedPlugin).setup(nuxtApp);
  for (const [key, value] of Object.entries(provide)) {
    nuxtApp[`$${key}`] = value;
  }
  return { nuxtApp, provide, hooks };
}

function define(options: IdentityOptions | ((nuxtApp: never) => IdentityOptions), plugin?: IdentityPluginOptions) {
  return defineIdentityPlugin(options as IdentityOptions, plugin);
}

describe("defineIdentityPlugin", () => {
  beforeEach(() => resetNuxtAppStub());
  afterEach(() => {
    (globalThis as { __identityTestServer?: boolean }).__identityTestServer = undefined;
    vi.restoreAllMocks();
  });

  describe("registration", () => {
    it("defaults to today's plugin values: name identityInstance, enforce pre, parallel", () => {
      const plugin = define({ api: makeApi() }) as unknown as DefinedPlugin;

      expect(plugin.name).toBe("identityInstance");
      expect(plugin.enforce).toBe("pre");
      expect(plugin.parallel).toBe(true);
      expect(plugin.dependsOn).toBeUndefined();
    });

    it("passes name, enforce, dependsOn and parallel through to Nuxt", () => {
      const plugin = define({ api: makeApi() }, {
        name: "myIdentity",
        enforce: "post",
        dependsOn: ["gqlClient"],
        parallel: false,
      }) as unknown as DefinedPlugin;

      expect(plugin).toMatchObject({ name: "myIdentity", enforce: "post", dependsOn: ["gqlClient"], parallel: false });
    });

    it("gives a named instance a plugin name of its own, so two plugin files never share one", () => {
      const plugin = define({ api: makeApi() }, { instanceName: "bearer" }) as unknown as DefinedPlugin;

      expect(plugin.name).toBe("identityInstance:bearer");
    });

    it("keeps the default plugin name when the instance is named \"identity\" explicitly", () => {
      const plugin = define({ api: makeApi() }, { instanceName: "identity" }) as unknown as DefinedPlugin;

      expect(plugin.name).toBe("identityInstance");
    });
  });

  describe("providing the instance", () => {
    it("provides the default instance as $identityInstance, where useIdentity() finds it", async () => {
      const { nuxtApp, provide } = await run(define({ api: makeApi() }));

      expect(Object.keys(provide)).toEqual(["identityInstance"]);
      expect(useIdentity()).toBe(nuxtApp.$identityInstance);
    });

    it("provides a named instance as $identityInstance:<name>, where only useIdentity(name) finds it", async () => {
      const { nuxtApp, provide } = await run(define(
        { api: makeApi(), cookies: bearerCookies },
        { instanceName: "bearer" },
      ));

      expect(Object.keys(provide)).toEqual(["identityInstance:bearer"]);
      expect(useIdentity("bearer")).toBe(nuxtApp["$identityInstance:bearer"]);
      // No fallback in either direction: the default was never provided, and asking for it throws.
      expect(nuxtApp.$identityInstance).toBeUndefined();
      expect(() => useIdentity()).toThrowError(IdentityInstanceMissingError);
    });

    it("a default and a named plugin on one app are two instances", async () => {
      const first = await run(define({ api: makeApi() }));
      const second = await run(define({ api: makeApi(), cookies: bearerCookies }, { instanceName: "bearer" }));

      expect(useIdentity()).not.toBe(useIdentity("bearer"));
      expect(first.nuxtApp).toBe(second.nuxtApp);
    });

    it("instanceName wins over options.name; options.name alone also names the instance", async () => {
      await run(define({ api: makeApi(), name: "ignored", cookies: bearerCookies }, { instanceName: "bearer" }));
      await run(define({ api: makeApi(), name: "viaOptions", cookies: { hasAccessToken: "v_acc", hasRefreshToken: "v_ref", accessTokenExpiry: "v_exp" } }));

      expect(() => useIdentity("bearer")).not.toThrow();
      expect(() => useIdentity("viaOptions")).not.toThrow();
      expect(() => useIdentity("ignored")).toThrowError(IdentityInstanceMissingError);
    });

    it("builds its options from a function of the Nuxt app", async () => {
      const api = makeApi();
      const options = vi.fn(() => ({ api }));

      const { nuxtApp } = await run(define(options));

      expect(options).toHaveBeenCalledExactlyOnceWith(nuxtApp);
      expect(useIdentity()).toBe(nuxtApp.$identityInstance);
    });
  });

  describe("the client bootstrap", () => {
    it("hooks app:suspense:resolve once while the session is unknown, and bootstraps from it", async () => {
      const api = makeApi();
      const { hooks } = await run(define({ api, crossTab: { locks: false } }));

      expect(hooks.hookOnce).toHaveBeenCalledExactlyOnceWith("app:suspense:resolve", expect.any(Function));
      expect(api.fetchUser).not.toHaveBeenCalled();

      hooks.fire();
      await vi.waitFor(() => expect(useIdentity().session.status.value).toBe(SessionStatuses.Anonymous));
    });

    it("registers nothing when SSR already settled the session (the payload says anonymous)", async () => {
      // The payload's `useState` is what the client starts from.
      useState("identity-session", createInitialSessionState).value.status = SessionStatuses.Anonymous;

      const { hooks } = await run(define({ api: makeApi(), crossTab: { locks: false } }));

      expect(hooks.hookOnce).not.toHaveBeenCalled();
    });

    it("skipBootstrap: the instance is built and provided, but no hook is registered", async () => {
      const skipBootstrap = vi.fn(() => true);

      const { hooks, nuxtApp } = await run(define({ api: makeApi(), crossTab: { locks: false } }, { skipBootstrap }));

      expect(skipBootstrap).toHaveBeenCalledOnce();
      expect(hooks.hookOnce).not.toHaveBeenCalled();
      expect(nuxtApp.$identityInstance).toBeDefined();
      expect(useIdentity().session.status.value).toBe(SessionStatuses.Unknown);
    });

    it("skipBootstrap returning false boots as usual", async () => {
      const { hooks } = await run(define({ api: makeApi(), crossTab: { locks: false } }, { skipBootstrap: () => false }));

      expect(hooks.hookOnce).toHaveBeenCalledOnce();
    });
  });

  describe("the server bootstrap", () => {
    it("defers to the client on a refresh cookie with no access token: the session stays unknown and the API is not called", async () => {
      cookieSeeds[defaults.hasRefreshToken] = "true";
      const api = makeApi();

      const { hooks } = await run(define({ api, crossTab: { locks: false } }), { server: true });

      expect(api.fetchUser).not.toHaveBeenCalled();
      expect(api.sendRefreshAccessTokenRequest).not.toHaveBeenCalled();
      expect(useIdentity().session.status.value).toBe(SessionStatuses.Unknown);
      // The server registers no client hook.
      expect(hooks.hookOnce).not.toHaveBeenCalled();
    });

    it("authenticates from the incoming access token and awaits it before the plugin resolves", async () => {
      cookieSeeds[defaults.hasAccessToken] = "true";
      const api = makeApi();

      await run(define({ api, crossTab: { locks: false } }), { server: true });

      expect(api.fetchUser).toHaveBeenCalledOnce();
      expect(useIdentity().session.status.value).toBe(SessionStatuses.Authenticated);
    });

    it("settles a visitor with no cookies anonymous without a call", async () => {
      const api = makeApi();

      await run(define({ api, crossTab: { locks: false } }), { server: true });

      expect(api.fetchUser).not.toHaveBeenCalled();
      expect(useIdentity().session.status.value).toBe(SessionStatuses.Anonymous);
    });

    it("skipBootstrap: no bootstrap on the server either, whatever the cookies say", async () => {
      cookieSeeds[defaults.hasAccessToken] = "true";
      const api = makeApi();

      await run(define({ api, crossTab: { locks: false } }, { skipBootstrap: () => true }), { server: true });

      expect(api.fetchUser).not.toHaveBeenCalled();
      expect(useIdentity().session.status.value).toBe(SessionStatuses.Unknown);
    });

    it("reads a named instance's own cookies, and its own state, not the default's", async () => {
      // Only the bearer instance's marker is present. If the SSR store had been built without the
      // name it would read the default cookie names, find none and settle anonymous with no call.
      cookieSeeds[bearerCookies.hasAccessToken] = "true";
      const api = makeApi();

      await run(
        define({ api, cookies: bearerCookies, crossTab: { locks: false } }, { instanceName: "bearer" }),
        { server: true },
      );

      expect(api.fetchUser).toHaveBeenCalledOnce();
      expect(useIdentity("bearer").session.status.value).toBe(SessionStatuses.Authenticated);
    });

    it("bootstraps each of two instances from its own cookies on one app", async () => {
      cookieSeeds[defaults.hasAccessToken] = "true";
      const userApi = makeApi();
      const bearerApi = makeApi();

      await run(define({ api: userApi, crossTab: { locks: false } }), { server: true });
      await run(
        define({ api: bearerApi, cookies: bearerCookies, crossTab: { locks: false } }, { instanceName: "bearer" }),
        { server: true },
      );

      expect(userApi.fetchUser).toHaveBeenCalledOnce();
      expect(bearerApi.fetchUser).not.toHaveBeenCalled();
      expect(useIdentity().session.status.value).toBe(SessionStatuses.Authenticated);
      expect(useIdentity("bearer").session.status.value).toBe(SessionStatuses.Anonymous);
    });
  });
});
