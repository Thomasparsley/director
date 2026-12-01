import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetNuxtAppStub, useNuxtApp } from "../../test/nuxtApp";
import { defaultIdentityCookieNames, resolveIdentityOptions } from "../config";
import type { IdentityOptions } from "../config";
import type { IdentityApi } from "../types/identityApi";

import { createIdentity } from "./createIdentity";
import { createNuxtSessionStore } from "./createNuxtSessionStore";

/**
 * Two instances on the default cookie names share one login in the browser: the jar's refs are
 * per instance, the cookies are not, so logging out of one expires the cookies the other reads.
 * That is a dev warning, never an error.
 */
const bearerCookies = { hasAccessToken: "b_acc", hasRefreshToken: "b_ref", accessTokenExpiry: "b_exp" };

function makeApi(): IdentityApi {
  return {
    sendLoginRequest: vi.fn(),
    sendRefreshAccessTokenRequest: vi.fn(),
    sendLogoutRequest: vi.fn().mockResolvedValue(undefined),
    fetchUser: vi.fn(),
  };
}

function build(options: Partial<IdentityOptions> = {}) {
  return createIdentity(resolveIdentityOptions({ api: makeApi(), crossTab: { locks: false }, ...options }));
}

function collisionWarnings(warn: { mock: { calls: unknown[][] } }): string[] {
  return warn.mock.calls
    .map(call => String(call[0]))
    .filter(message => message.startsWith("[identity]") && message.includes("already reads"));
}

describe("cookie-name collisions between instances", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    resetNuxtAppStub();
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("warns when a second instance registers with the default cookie names, naming both instances and the cookies", () => {
    build();
    expect(collisionWarnings(warn)).toEqual([]);

    build({ name: "impersonation" });

    const warnings = collisionWarnings(warn);
    expect(warnings).toHaveLength(Object.keys(defaultIdentityCookieNames).length);
    for (const cookie of Object.values(defaultIdentityCookieNames)) {
      expect(warnings.some(message => message.includes(`"${cookie}"`))).toBe(true);
    }
    expect(warnings[0]).toContain("\"impersonation\"");
    expect(warnings[0]).toContain("\"identity\"");
  });

  it("does not throw, and the colliding instance is still built", () => {
    build();

    expect(() => build({ name: "impersonation" })).not.toThrow();
  });

  it("warns for the first claim only once per instance and cookie, however often a store is built for it", () => {
    build();
    build({ name: "second" });
    const count = collisionWarnings(warn).length;

    // The plugin's SSR bootstrap builds the same instance's store a second time: not a new clash.
    createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames, name: "second" });

    expect(collisionWarnings(warn)).toHaveLength(count);
  });

  it("is silent for a single instance, including its own store built twice", () => {
    build();
    createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });

    expect(collisionWarnings(warn)).toEqual([]);
  });

  it("is silent when the instances have their own cookie names", () => {
    build();
    build({ name: "bearer", cookies: bearerCookies });

    expect(collisionWarnings(warn)).toEqual([]);
  });

  it("warns for just the names two instances share, not for the ones that differ", () => {
    build();
    build({ name: "partial", cookies: { hasAccessToken: "p_acc", hasRefreshToken: defaultIdentityCookieNames.hasRefreshToken, accessTokenExpiry: "p_exp" } });

    const warnings = collisionWarnings(warn);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(`"${defaultIdentityCookieNames.hasRefreshToken}"`);
  });

  it("is tracked per Nuxt app: a fresh app starts with no claims", () => {
    build();
    resetNuxtAppStub();
    const freshApp = useNuxtApp();

    build({ name: "impersonation" });

    expect(collisionWarnings(warn)).toEqual([]);
    expect(useNuxtApp()).toBe(freshApp);
  });

  it("leaves no key on the Nuxt app for it", () => {
    build();
    build({ name: "impersonation" });

    expect(Object.keys(useNuxtApp()).filter(key => /claim/i.test(key))).toEqual([]);
  });

  it("also covers a store built directly, with no createIdentity", () => {
    createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });

    createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames, name: "other" });

    expect(collisionWarnings(warn).length).toBeGreaterThan(0);
  });
});
