import { beforeEach, describe, expect, it } from "vitest";

import { defaultIdentityCookieNames } from "../config";
import type { IdentityUser } from "../types/user";

import { createIdentitySessionStore } from "./identitySessionStore";
import { createSessionState } from "./sessionState";
import type { CookieJarPort, IdentitySessionStore, IdentityTokens } from "./storeContract";
import { createCookieMarkerTokens, createInMemoryTokens, createWebStorageTokens } from "./tokenAdapters";

const aUser = { name: "a" } as IdentityUser;
const EXPIRY = Date.parse("2030-01-01T00:30:00.000Z");
const names = defaultIdentityCookieNames;
const storageKeys = { accessToken: "t.access", refreshToken: "t.refresh", accessTokenExpiry: "t.expiry" };

/**
 * One adapter plus the hand that plays "another tab, or the server": `write` changes what the
 * backing holds without going through the adapter, exactly as a sibling's write would.
 */
interface Backing {
  tokens: () => IdentityTokens
  write: (view: { access?: boolean, refresh?: boolean, expiry?: number | null | string }) => void
  /** Whether a write from outside is meant to show up after `sync()`. */
  shared: boolean
}

function fakeJarBacking(): Backing {
  const cookies = new Map<string, string>();
  const jar: CookieJarPort = {
    read: name => cookies.get(name),
    expire: name => void cookies.delete(name),
    notify() {},
  };
  return {
    shared: true,
    tokens: () => createCookieMarkerTokens({ names, jar }),
    write({ access, refresh, expiry }) {
      const set = (name: string, on: boolean | undefined, value = "true") => {
        if (on === true) {
          cookies.set(name, value);
        }
        else if (on === false) {
          cookies.delete(name);
        }
      };
      set(names.hasAccessToken, access);
      set(names.hasRefreshToken, refresh);
      if (expiry !== undefined) {
        set(names.accessTokenExpiry, expiry !== null, String(expiry));
      }
    },
  };
}

function storageBacking(storage: () => Storage): Backing {
  return {
    shared: true,
    tokens: () => createWebStorageTokens({ storage: storage(), keys: storageKeys }),
    write({ access, refresh, expiry }) {
      const put = (key: string, on: boolean | undefined, value = "token") => {
        if (on === true) {
          storage().setItem(key, value);
        }
        else if (on === false) {
          storage().removeItem(key);
        }
      };
      put(storageKeys.accessToken, access);
      put(storageKeys.refreshToken, refresh);
      if (expiry !== undefined) {
        put(storageKeys.accessTokenExpiry, expiry !== null, String(expiry));
      }
    },
  };
}

/** In memory nothing is written from outside: the app that holds the token is the only writer. */
function memoryBacking(): Backing {
  let current: ReturnType<typeof createInMemoryTokens> | undefined;
  return {
    shared: false,
    tokens: () => (current = createInMemoryTokens()),
    write({ access, refresh, expiry }) {
      current!.setTokens({
        accessToken: access === undefined ? undefined : access ? "token" : null,
        refreshToken: refresh === undefined ? undefined : refresh ? "token" : null,
        expiresAtMs: expiry === undefined ? undefined : typeof expiry === "string" ? null : expiry,
      });
    },
  };
}

const adapters: Array<[string, () => Backing, boolean]> = [
  ["cookie markers (fake jar)", fakeJarBacking, true],
  ["in memory", memoryBacking, false],
  ["localStorage", () => storageBacking(() => localStorage), true],
  ["sessionStorage", () => storageBacking(() => sessionStorage), false],
];

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe.each(adapters)("the token contract over %s", (_name, makeBacking, sharedAcrossTabs) => {
  it("starts with nothing", () => {
    const tokens = makeBacking().tokens();

    expect(tokens.hasAccessToken.value).toBe(false);
    expect(tokens.hasRefreshToken.value).toBe(false);
    expect(tokens.sharedExpiryMs.value).toBeNull();
    expect(tokens.readAccessToken()).toEqual({ present: false, expiresAtMs: null });
  });

  it(`reports sharedAcrossTabs: ${sharedAcrossTabs}`, () => {
    expect(makeBacking().tokens().sharedAcrossTabs).toBe(sharedAcrossTabs);
  });

  it("reports the access token, the refresh token and the expiry together", () => {
    const backing = makeBacking();
    const tokens = backing.tokens();

    backing.write({ access: true, refresh: true, expiry: EXPIRY });
    tokens.sync();

    expect(tokens.hasAccessToken.value).toBe(true);
    expect(tokens.hasRefreshToken.value).toBe(true);
    expect(tokens.sharedExpiryMs.value).toBe(EXPIRY);
    expect(tokens.readAccessToken()).toEqual({ present: true, expiresAtMs: EXPIRY });
  });

  it("reports the refresh token on its own, the logged-in-yesterday state", () => {
    const backing = makeBacking();
    const tokens = backing.tokens();

    backing.write({ refresh: true });
    tokens.sync();

    expect(tokens.hasAccessToken.value).toBe(false);
    expect(tokens.hasRefreshToken.value).toBe(true);
  });

  it("reads a marker without an expiry as present with an unknown expiry", () => {
    const backing = makeBacking();
    const tokens = backing.tokens();

    backing.write({ access: true });
    tokens.sync();

    expect(tokens.readAccessToken()).toEqual({ present: true, expiresAtMs: null });
  });

  it("clear() forgets the access token, the refresh token and the expiry", () => {
    const backing = makeBacking();
    const tokens = backing.tokens();
    backing.write({ access: true, refresh: true, expiry: EXPIRY });
    tokens.sync();

    tokens.clear();

    expect(tokens.hasAccessToken.value).toBe(false);
    expect(tokens.hasRefreshToken.value).toBe(false);
    expect(tokens.sharedExpiryMs.value).toBeNull();
    expect(tokens.readAccessToken()).toEqual({ present: false, expiresAtMs: null });
  });

  it("a token that was cleared stays gone after a sync", () => {
    const backing = makeBacking();
    const tokens = backing.tokens();
    backing.write({ access: true, refresh: true, expiry: EXPIRY });
    tokens.sync();

    tokens.clear();
    tokens.sync();

    expect(tokens.readAccessToken()).toEqual({ present: false, expiresAtMs: null });
    expect(tokens.hasRefreshToken.value).toBe(false);
  });

  if (sharedAcrossTabs) {
    it("shows another tab's write only once sync() runs", () => {
      const backing = makeBacking();
      const tokens = backing.tokens();

      backing.write({ access: true, expiry: EXPIRY });
      expect(tokens.readAccessToken()).toEqual({ present: false, expiresAtMs: null });

      tokens.sync();

      expect(tokens.readAccessToken()).toEqual({ present: true, expiresAtMs: EXPIRY });
    });

    it("sees a sibling's later renewal after sync()", () => {
      const backing = makeBacking();
      const tokens = backing.tokens();
      backing.write({ access: true, expiry: EXPIRY });
      tokens.sync();

      backing.write({ expiry: EXPIRY + 30 * 60_000 });
      tokens.sync();

      expect(tokens.sharedExpiryMs.value).toBe(EXPIRY + 30 * 60_000);
    });

    it("ignores an expiry it cannot parse", () => {
      const backing = makeBacking();
      const tokens = backing.tokens();

      backing.write({ access: true, expiry: "not-a-timestamp" });
      tokens.sync();

      expect(tokens.readAccessToken()).toEqual({ present: true, expiresAtMs: null });
    });
  }
  else if (_name === "in memory") {
    it("sync() changes nothing", () => {
      const backing = makeBacking();
      const tokens = backing.tokens();
      backing.write({ access: true, refresh: true, expiry: EXPIRY });

      tokens.sync();

      expect(tokens.readAccessToken()).toEqual({ present: true, expiresAtMs: EXPIRY });
      expect(tokens.hasRefreshToken.value).toBe(true);
    });
  }
});

describe("sharedAcrossTabs", () => {
  it("is true for the cookie adapter, whatever the jar", () => {
    const jar: CookieJarPort = { read: () => undefined, expire() {}, notify() {} };
    expect(createCookieMarkerTokens({ names, jar }).sharedAcrossTabs).toBe(true);
  });

  it("is true for localStorage and false for sessionStorage", () => {
    expect(createWebStorageTokens({ storage: localStorage, keys: storageKeys }).sharedAcrossTabs).toBe(true);
    expect(createWebStorageTokens({ storage: sessionStorage, keys: storageKeys }).sharedAcrossTabs).toBe(false);
  });

  it("is false for a storage that is neither, such as a stand-in", () => {
    const storage = { getItem: () => null, setItem() {}, removeItem() {} };
    expect(createWebStorageTokens({ storage, keys: storageKeys }).sharedAcrossTabs).toBe(false);
  });

  it("is false for the in-memory adapter", () => {
    expect(createInMemoryTokens().sharedAcrossTabs).toBe(false);
  });

  it("is what the store reports", () => {
    const store = createIdentitySessionStore({ state: createSessionState(), tokens: createInMemoryTokens() });
    expect(store.sharedAcrossTabs).toBe(false);
  });

  it("lets two localStorage adapters see one another's writes after sync(), and two in-memory ones not", () => {
    const a = createWebStorageTokens({ storage: localStorage, keys: storageKeys });
    const b = createWebStorageTokens({ storage: localStorage, keys: storageKeys });
    a.sync();
    a.clear();
    localStorage.setItem(storageKeys.accessToken, "token");
    b.sync();
    expect(b.hasAccessToken.value).toBe(true);

    const memoryA = createInMemoryTokens();
    memoryA.setTokens({ accessToken: "token" });
    expect(createInMemoryTokens().hasAccessToken.value).toBe(false);
  });
});

describe("the bearer adapters", () => {
  it("hold what the app gives them, and an omitted field is left alone", () => {
    const tokens = createInMemoryTokens();

    tokens.setTokens({ accessToken: "a", refreshToken: "r", expiresAtMs: EXPIRY });
    tokens.setTokens({ accessToken: "b" });

    expect(tokens.getAccessToken()).toBe("b");
    expect(tokens.getRefreshToken()).toBe("r");
    expect(tokens.readAccessToken()).toEqual({ present: true, expiresAtMs: EXPIRY });
  });

  it("clear a field given null", () => {
    const tokens = createInMemoryTokens();
    tokens.setTokens({ accessToken: "a", refreshToken: "r", expiresAtMs: EXPIRY });

    tokens.setTokens({ refreshToken: null, expiresAtMs: null });

    expect(tokens.hasRefreshToken.value).toBe(false);
    expect(tokens.readAccessToken()).toEqual({ present: true, expiresAtMs: null });
  });

  it("web storage writes through to the storage and reads back from it", () => {
    const tokens = createWebStorageTokens({ storage: localStorage, keys: storageKeys });

    tokens.setTokens({ accessToken: "a", refreshToken: "r", expiresAtMs: EXPIRY });

    expect(localStorage.getItem(storageKeys.accessToken)).toBe("a");
    expect(localStorage.getItem(storageKeys.accessTokenExpiry)).toBe(String(EXPIRY));
    expect(tokens.getRefreshToken()).toBe("r");
    expect(tokens.readAccessToken()).toEqual({ present: true, expiresAtMs: EXPIRY });
  });

  it("web storage treats a storage that throws as one that holds nothing", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };

    const tokens = createWebStorageTokens({ storage: broken, keys: storageKeys });
    tokens.setTokens({ accessToken: "a" });
    tokens.clear();

    expect(tokens.readAccessToken()).toEqual({ present: false, expiresAtMs: null });
  });
});

describe("createSessionState", () => {
  it("starts unknown, with no user, expiry or reason", () => {
    const state = createSessionState();

    expect(state.status.value).toBe("unknown");
    expect(state.user.value).toBeUndefined();
    expect(state.localExpiresAtMs.value).toBeNull();
    expect(state.expiredReason.value).toBeNull();
    expect(state.isAuthorized.value).toBe(false);
  });

  it("holds plain refs: two states share nothing", () => {
    const a = createSessionState();
    const b = createSessionState();

    a.setAuthenticated(aUser);

    expect(b.status.value).toBe("unknown");
  });
});

describe.each(adapters)("the joined store over %s", (_name, makeBacking, sharedAcrossTabs) => {
  function setup(): { store: IdentitySessionStore, backing: Backing } {
    const backing = makeBacking();
    return { backing, store: createIdentitySessionStore({ state: createSessionState(), tokens: backing.tokens() }) };
  }

  it("runs the state machine", () => {
    const { store } = setup();

    store.setAuthenticating();
    expect(store.status.value).toBe("authenticating");
    store.setAuthenticated(aUser);
    expect(store.isAuthorized.value).toBe(true);
    expect(store.user.value).toEqual(aUser);
    store.setExpired("idle-timeout");
    expect(store.status.value).toBe("expired");
    expect(store.expiredReason.value).toBe("idle-timeout");
    expect(store.isAuthorized.value).toBe(false);
    store.setAnonymous();
    expect(store.user.value).toBeUndefined();
    expect(store.expiredReason.value).toBeNull();
  });

  it("reports sharedAcrossTabs from its tokens", () => {
    expect(setup().store.sharedAcrossTabs).toBe(sharedAcrossTabs);
  });

  it("applyExpiry records the refreshAfter when the tokens carry no expiry", () => {
    const { store } = setup();

    store.applyExpiry("2030-01-01T00:10:00.000Z");

    expect(store.expiresAtMs.value).toBe(Date.parse("2030-01-01T00:10:00.000Z"));
  });

  it("clearToken forgets the expiry and the refresh token, and leaves user and status", () => {
    const { store, backing } = setup();
    backing.write({ access: true, refresh: true, expiry: EXPIRY });
    store.syncTokens();
    store.setAuthenticated(aUser);
    store.applyExpiry("2030-01-01T00:10:00.000Z");

    store.clearToken();

    expect(store.hasAccessToken.value).toBe(false);
    expect(store.hasRefreshToken.value).toBe(false);
    expect(store.expiresAtMs.value).toBeNull();
    expect(store.readAccessToken()).toEqual({ present: false, expiresAtMs: null });
    expect(store.status.value).toBe("authenticated");
    expect(store.user.value).toEqual(aUser);
  });

  it("a final Missing expires the session without clearing the markers", () => {
    const { store, backing } = setup();
    backing.write({ access: true, refresh: true, expiry: EXPIRY });
    store.syncTokens();
    store.setAuthenticated(aUser);

    store.setExpired("refresh-rejected");

    expect(store.status.value).toBe("expired");
    expect(store.hasRefreshToken.value).toBe(true);
    expect(store.readAccessToken().present).toBe(true);
  });

  if (sharedAcrossTabs) {
    it("prefers the shared expiry over the refreshAfter of the last login", () => {
      const { store, backing } = setup();
      backing.write({ access: true, expiry: EXPIRY });
      store.syncTokens();

      store.applyExpiry("2030-01-01T00:10:00.000Z");

      expect(store.expiresAtMs.value).toBe(EXPIRY);
    });

    it("falls back to the refreshAfter when the shared expiry cannot be read", () => {
      const { store, backing } = setup();
      backing.write({ access: true, expiry: "not-a-timestamp" });

      store.applyExpiry("2030-01-01T00:10:00.000Z");

      expect(store.expiresAtMs.value).toBe(Date.parse("2030-01-01T00:10:00.000Z"));
    });

    it("syncTokens picks up an expiry another tab moved forward", () => {
      const { store, backing } = setup();
      backing.write({ expiry: EXPIRY });
      store.syncTokens();

      backing.write({ expiry: EXPIRY + 30 * 60_000 });
      store.syncTokens();

      expect(store.expiresAtMs.value).toBe(EXPIRY + 30 * 60_000);
    });

    it("adoptSharedExpiry makes the shared expiry the tab's own", () => {
      const { store, backing } = setup();
      store.applyExpiry("2030-01-01T00:10:00.000Z");
      backing.write({ access: true, expiry: EXPIRY });

      store.adoptSharedExpiry();
      // Once the shared view stops carrying an expiry, the tab's own is what it adopted.
      backing.write({ expiry: null });
      store.syncTokens();

      expect(store.expiresAtMs.value).toBe(EXPIRY);
    });

    it("adoptSharedExpiry leaves the tab's expiry alone when nothing readable is shared", () => {
      const { store } = setup();
      store.applyExpiry("2030-01-01T00:10:00.000Z");

      store.adoptSharedExpiry();

      expect(store.expiresAtMs.value).toBe(Date.parse("2030-01-01T00:10:00.000Z"));
    });
  }
});
