import { beforeEach, describe, expect, it } from "vitest";

// Resolved to the same module the store reaches via the `#app` alias (see
// vitest.config.ts), so seeding cookies here is what the store sees.
import { cookieCalls, cookieSeeds, resetNuxtAppStub } from "../../test/nuxtApp";
import type { IdentityUser } from "../types/user";

import { defaultIdentityCookieNames } from "../config";

import { createNuxtSessionStore } from "../composables/createNuxtSessionStore";

const aUser = { name: "a" } as IdentityUser;

describe("createNuxtSessionStore - state machine", () => {
  beforeEach(() => resetNuxtAppStub());

  it("marks the session authenticated and exposes the user", () => {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    store.setAuthenticated(aUser);

    expect(store.status.value).toBe("authenticated");
    expect(store.isAuthorized.value).toBe(true);
    expect(store.user.value).toEqual(aUser);
  });

  it("setAnonymous clears the user and authorization", () => {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    store.setAuthenticated(aUser);
    store.setAnonymous();

    expect(store.status.value).toBe("anonymous");
    expect(store.isAuthorized.value).toBe(false);
    expect(store.user.value).toBeUndefined();
  });

  it("authenticating is not yet authorized", () => {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    store.setAuthenticating();

    expect(store.status.value).toBe("authenticating");
    expect(store.isAuthorized.value).toBe(false);
  });

  it("expired drops authorization and records the reason", () => {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    store.setAuthenticated(aUser);
    store.setExpired("idle-timeout");

    expect(store.status.value).toBe("expired");
    expect(store.isAuthorized.value).toBe(false);
  });

  it("shares one reactive state across instances", () => {
    createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames }).setAuthenticated(aUser);
    // A separately-obtained instance sees the same state.
    expect(createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames }).isAuthorized.value).toBe(true);
  });
});

describe("createNuxtSessionStore - token expiry", () => {
  beforeEach(() => resetNuxtAppStub());

  it("applyExpiry records the expiry as epoch ms", () => {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    const iso = "2030-01-01T00:00:00.000Z";
    store.applyExpiry(iso);
    expect(store.expiresAtMs.value).toBe(Date.parse(iso));
  });

  it("clearToken forgets the expiry", () => {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    store.applyExpiry("2030-01-01T00:00:00.000Z");
    store.clearToken();
    expect(store.expiresAtMs.value).toBeNull();
  });
});

describe("createNuxtSessionStore - access token expiry cookie", () => {
  beforeEach(() => resetNuxtAppStub());

  const inCookie = Date.parse("2030-01-01T00:30:00.000Z");
  const fromBody = "2030-01-01T00:10:00.000Z";

  it("seeds the expiry from the cookie, with no login or refresh in this page load", () => {
    // `useCookie` hands the digits back as a number (destr).
    cookieSeeds["acc_tkn_exp"] = inCookie;

    expect(createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames }).expiresAtMs.value).toBe(inCookie);
  });

  it("reads the digits when they arrive as a string", () => {
    cookieSeeds["acc_tkn_exp"] = String(inCookie);

    expect(createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames }).expiresAtMs.value).toBe(inCookie);
  });

  it("prefers the cookie over the refreshAfter of the last login/refresh", () => {
    cookieSeeds["acc_tkn_exp"] = inCookie;
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });

    store.applyExpiry(fromBody);

    expect(store.expiresAtMs.value).toBe(inCookie);
  });

  it("falls back to refreshAfter when the cookie is missing", () => {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    expect(store.expiresAtMs.value).toBeNull();

    store.applyExpiry(fromBody);

    expect(store.expiresAtMs.value).toBe(Date.parse(fromBody));
  });

  it("falls back to refreshAfter when the cookie cannot be parsed", () => {
    cookieSeeds["acc_tkn_exp"] = "not-a-timestamp";
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    expect(store.expiresAtMs.value).toBeNull();

    store.applyExpiry(fromBody);

    expect(store.expiresAtMs.value).toBe(Date.parse(fromBody));
  });

  it("syncTokens picks up an expiry another tab moved forward", () => {
    cookieSeeds["acc_tkn_exp"] = inCookie;
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });

    cookieSeeds["acc_tkn_exp"] = inCookie + 30 * 60_000;
    store.syncTokens();

    expect(store.expiresAtMs.value).toBe(inCookie + 30 * 60_000);
  });

  it("syncTokens re-reads the expiry cookie too", () => {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });

    cookieSeeds["acc_tkn_exp"] = inCookie;
    store.syncTokens();

    expect(store.expiresAtMs.value).toBe(inCookie);
  });

  it("clearToken drops the expiry cookie, so a stale one cannot outlive the token", () => {
    cookieSeeds["acc_tkn_exp"] = inCookie;
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });

    store.clearToken();

    expect(store.expiresAtMs.value).toBeNull();
  });

  it("reads the cookie under an app-configured name", () => {
    resetNuxtAppStub();
    cookieSeeds["acc_tkn_exp"] = inCookie;
    cookieSeeds["my_exp"] = inCookie + 1;

    const store = createNuxtSessionStore({ cookieNames: { ...defaultIdentityCookieNames, accessTokenExpiry: "my_exp" } });

    expect(store.expiresAtMs.value).toBe(inCookie + 1);
  });
});

describe("createNuxtSessionStore - shared cookie ownership (B4)", () => {
  beforeEach(() => resetNuxtAppStub());

  it("uses a single cookie ref so a clear in one instance is seen by another", () => {
    cookieSeeds["has_acc_tkn"] = "true";

    const a = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    const b = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    expect(a.hasAccessToken.value).toBe(true);
    expect(b.hasAccessToken.value).toBe(true);

    a.clearToken();

    // Without a shared ref (the old bug) b would still report true.
    expect(b.hasAccessToken.value).toBe(false);
  });

  it("creates the underlying cookie refs only once per app", () => {
    createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });

    // One per cookie: has_acc_tkn, has_rfrsh_tkn and acc_tkn_exp.
    expect(cookieCalls.count).toBe(3);
  });
});

describe("createNuxtSessionStore - refresh token cookie", () => {
  beforeEach(() => resetNuxtAppStub());

  it("reports the refresh cookie independently of the access token", () => {
    cookieSeeds["has_rfrsh_tkn"] = "true";

    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });

    // The "logged in yesterday, browser restarted" state that startup recovery keys off.
    expect(store.hasAccessToken.value).toBe(false);
    expect(store.hasRefreshToken.value).toBe(true);
  });

  it("clearToken drops the refresh marker too", () => {
    cookieSeeds["has_acc_tkn"] = "true";
    cookieSeeds["has_rfrsh_tkn"] = "true";

    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    expect(store.hasRefreshToken.value).toBe(true);

    store.clearToken();

    // Otherwise bootstrap would keep retrying a session the server has already killed.
    expect(store.hasRefreshToken.value).toBe(false);
  });
});

describe("createNuxtSessionStore - configurable cookie names", () => {
  beforeEach(() => resetNuxtAppStub());

  it("reads the marker cookies under the app-configured names", () => {
    cookieSeeds["my_acc"] = "true";
    cookieSeeds["my_rfrsh"] = "true";

    const store = createNuxtSessionStore({
      cookieNames: { ...defaultIdentityCookieNames, hasAccessToken: "my_acc", hasRefreshToken: "my_rfrsh" },
    });

    expect(store.hasAccessToken.value).toBe(true);
    expect(store.hasRefreshToken.value).toBe(true);
  });
});
