import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cookieCalls, cookieSeeds, deferredRefresh, resetNuxtAppStub } from "../../test/nuxtApp";

import { defaultIdentityCookieNames } from "../config";

import { createNuxtSessionStore } from "../composables/createNuxtSessionStore";

// happy-dom keeps a real cookie jar behind `document.cookie`, so these specs script it the way
// another tab or the server would, and run with `refreshCookie` deferred (as in a browser
// without cookie-store events): whatever the store reports must come from its synchronous read.
const exp = Date.parse("2030-01-01T00:30:00.000Z");
const names = ["has_acc_tkn", "has_rfrsh_tkn", "acc_tkn_exp", "my_exp"];

function expireJar(): void {
  for (const name of names) {
    document.cookie = `${name}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  }
}

describe("createNuxtSessionStore - synchronous cookie jar", () => {
  beforeEach(() => {
    resetNuxtAppStub();
    deferredRefresh.enabled = true;
    expireJar();
  });
  afterEach(() => {
    expireJar();
    vi.restoreAllMocks();
  });

  it("creates the three shared refs as read-only, with an undefined default", () => {
    createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });

    expect(cookieCalls.options).toHaveLength(3);
    for (const options of cookieCalls.options) {
      expect(options).toMatchObject({ readonly: true });
      expect((options.default as () => unknown)()).toBeUndefined();
    }
  });

  it("makes a jar write visible straight after syncTokens, with no refreshCookie round-trip", () => {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    expect(store.hasAccessToken.value).toBe(false);
    expect(store.hasRefreshToken.value).toBe(false);

    document.cookie = "has_acc_tkn=true; Path=/";
    document.cookie = "has_rfrsh_tkn=true; Path=/";
    document.cookie = `acc_tkn_exp=${exp}; Path=/`;
    store.syncTokens();

    expect(store.hasAccessToken.value).toBe(true);
    expect(store.hasRefreshToken.value).toBe(true);
    expect(store.expiresAtMs.value).toBe(exp);
    expect(store.readAccessToken()).toEqual({ present: true, expiresAtMs: exp });
  });

  it("syncTokens reads the jar synchronously", () => {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    document.cookie = `acc_tkn_exp=${exp}; Path=/`;
    store.syncTokens();
    expect(store.expiresAtMs.value).toBe(exp);

    // Another tab renews.
    document.cookie = `acc_tkn_exp=${exp + 60_000}; Path=/`;
    store.syncTokens();
    expect(store.expiresAtMs.value).toBe(exp + 60_000);
  });

  it("reads a removed cookie as gone", () => {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    document.cookie = "has_acc_tkn=true; Path=/";
    store.syncTokens();
    expect(store.hasAccessToken.value).toBe(true);

    document.cookie = "has_acc_tkn=; Path=/; Max-Age=0";
    store.syncTokens();

    expect(store.hasAccessToken.value).toBe(false);
  });

  it("reads the jar under app-configured cookie names", () => {
    resetNuxtAppStub();
    deferredRefresh.enabled = true;
    const store = createNuxtSessionStore({ cookieNames: { ...defaultIdentityCookieNames, accessTokenExpiry: "my_exp" } });
    document.cookie = `acc_tkn_exp=${exp}; Path=/`;
    document.cookie = `my_exp=${exp + 1}; Path=/`;

    store.syncTokens();

    expect(store.expiresAtMs.value).toBe(exp + 1);
  });

  it("reports a legacy marker without an expiry as present, with no expiry", () => {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    document.cookie = "has_acc_tkn=true; Path=/";

    store.syncTokens();

    expect(store.readAccessToken()).toEqual({ present: true, expiresAtMs: null });
    expect(store.expiresAtMs.value).toBeNull();
  });

  it("still calls refreshCookie so other refs follow", () => {
    // The stub's refreshCookie copies the seed into every ref of that name.
    deferredRefresh.enabled = false;
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    cookieSeeds["acc_tkn_exp"] = exp;

    store.syncTokens();

    expect(store.expiresAtMs.value).toBe(exp);
  });

  it("never writes document.cookie when the refs are assigned", () => {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    document.cookie = "has_acc_tkn=true; Path=/";
    document.cookie = `acc_tkn_exp=${exp}; Path=/`;
    const writes = vi.spyOn(document, "cookie", "set");

    store.syncTokens();
    store.syncTokens();
    store.adoptSharedExpiry();

    expect(writes).not.toHaveBeenCalled();
    expect(store.hasAccessToken.value).toBe(true);
  });

  it("clearToken expires all three cookie names", () => {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    document.cookie = "has_acc_tkn=true; Path=/";
    document.cookie = "has_rfrsh_tkn=true; Path=/";
    document.cookie = `acc_tkn_exp=${exp}; Path=/`;
    store.syncTokens();
    const writes = vi.spyOn(document, "cookie", "set");

    store.clearToken();

    expect(writes.mock.calls.map(([value]) => value)).toEqual([
      "has_acc_tkn=; Path=/; Max-Age=0",
      "has_rfrsh_tkn=; Path=/; Max-Age=0",
      "acc_tkn_exp=; Path=/; Max-Age=0",
    ]);
    // happy-dom may keep an emptied entry listed; what matters is that no value survives.
    expect(document.cookie).not.toMatch(/=[^;\s]/);
    expect(store.hasAccessToken.value).toBe(false);
    expect(store.hasRefreshToken.value).toBe(false);
    expect(store.expiresAtMs.value).toBeNull();
  });

  it("adoptSharedExpiry takes the expiry the jar holds", () => {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    store.applyExpiry("2030-01-01T00:10:00.000Z");
    expect(store.expiresAtMs.value).toBe(Date.parse("2030-01-01T00:10:00.000Z"));

    document.cookie = `acc_tkn_exp=${exp}; Path=/`;
    store.adoptSharedExpiry();

    expect(store.expiresAtMs.value).toBe(exp);
  });

  it("adoptSharedExpiry leaves state alone when the jar has no expiry", () => {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    store.applyExpiry("2030-01-01T00:10:00.000Z");

    store.adoptSharedExpiry();

    expect(store.expiresAtMs.value).toBe(Date.parse("2030-01-01T00:10:00.000Z"));
  });

  it("adoptSharedExpiry ignores an unreadable expiry in the jar", () => {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    store.applyExpiry("2030-01-01T00:10:00.000Z");
    document.cookie = "acc_tkn_exp=soon; Path=/";

    store.adoptSharedExpiry();

    expect(store.expiresAtMs.value).toBe(Date.parse("2030-01-01T00:10:00.000Z"));
  });
});
