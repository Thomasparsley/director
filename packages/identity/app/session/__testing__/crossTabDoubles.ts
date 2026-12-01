import { vi } from "vitest";

import { defaultIdentityCookieNames } from "../../config";
import { createCrossTabExchange, identityLockName } from "../crossTabExchange";
import type { CrossTabExchange, LockManagerLike } from "../crossTabExchange";
import { RefreshErrorResults } from "../../errors/identityApiErrors";
import { createIdentitySessionStore } from "../identitySessionStore";
import { createSessionState } from "../sessionState";
import { createIdentitySession } from "../sessionService";
import type { AccessTokenView, CookieJarPort, IdentitySessionStore } from "../storeContract";
import { createCookieMarkerTokens, createWebStorageTokens } from "../tokenAdapters";

import { makeFakeApi } from "./sessionDoubles";
import type { FakeApi } from "./sessionDoubles";

/**
 * Doubles for everything that crosses tabs: one lock, one cookie jar, and a token API that
 * rotates the refresh token against that jar. Shared by `crossTabExchange.spec.ts` and
 * `sessionServiceCrossTab.spec.ts`, and meant to be reused by whatever else needs "two tabs of
 * one browser profile" (the 401 split).
 */

export interface FakeLock extends LockManagerLike {
  /** Names the lock was asked for, in order. */
  readonly requested: string[]
  /** How many callbacks ran at once at the most. A correct lock keeps this at 1. */
  readonly maxConcurrent: () => number
}

/**
 * A FIFO promise queue standing in for `navigator.locks`: one holder at a time, the rest wait in
 * arrival order. A callback that throws releases the lock, as the real one does.
 */
export function makeFakeLock(): FakeLock {
  let tail: Promise<unknown> = Promise.resolve();
  let running = 0;
  let peak = 0;
  const requested: string[] = [];

  return {
    requested,
    maxConcurrent: () => peak,
    request<T>(name: string, callback: () => Promise<T>): Promise<T> {
      requested.push(name);
      const run = tail.then(async () => {
        running++;
        peak = Math.max(peak, running);
        try {
          return await callback();
        }
        finally {
          running--;
        }
      });
      tail = run.catch(() => {});
      return run;
    },
  };
}

/** What the shared cookie jar holds: the two markers and the expiry cookie. */
export interface FakeJar {
  present: boolean
  hasRefresh: boolean
  expiresAtMs: number | null
}

/**
 * What backs the jar: `cookie` is a plain object behind a fake `CookieJarPort`; `localStorage`
 * keeps the same three fields in the real `localStorage`, so the stores read what another tab
 * wrote there. A spec file picks one before it builds anything; the default is `cookie`.
 */
export type JarBackend = "cookie" | "localStorage";

let jarBackend: JarBackend = "cookie";

export function selectJarBackend(backend: JarBackend): void {
  jarBackend = backend;
}

const storageKeys = { accessToken: "fake.access", refreshToken: "fake.refresh", accessTokenExpiry: "fake.expiry" };

function makeStorageJar(): FakeJar {
  const flag = (key: string) => ({
    enumerable: true,
    get: () => localStorage.getItem(key) !== null,
    set: (on: boolean) => (on ? localStorage.setItem(key, "token") : localStorage.removeItem(key)),
  });
  return Object.defineProperties({} as FakeJar, {
    present: flag(storageKeys.accessToken),
    hasRefresh: flag(storageKeys.refreshToken),
    expiresAtMs: {
      enumerable: true,
      get: () => {
        const raw = localStorage.getItem(storageKeys.accessTokenExpiry);
        return raw === null ? null : Number(raw);
      },
      set: (ms: number | null) =>
        ms === null ? localStorage.removeItem(storageKeys.accessTokenExpiry) : localStorage.setItem(storageKeys.accessTokenExpiry, String(ms)),
    },
  });
}

export function makeFakeJar(initial: Partial<FakeJar> = {}): FakeJar {
  const jar = jarBackend === "localStorage" ? makeStorageJar() : ({} as FakeJar);
  return Object.assign(jar, { present: true, hasRefresh: true, expiresAtMs: null, ...initial });
}

export function makeFakeClock(startMs = 1_000_000) {
  const clock = { t: startMs, now: () => clock.t, advance: (ms: number) => void (clock.t += ms) };
  return clock;
}

export type FakeClock = ReturnType<typeof makeFakeClock>;

export interface JarApiOptions {
  clock: FakeClock
  /** How far past `now` a refresh puts the expiry. */
  lifetimeMs?: number
  /** `false` models a legacy backend that sets the marker but no expiry cookie. */
  setsExpiry?: boolean
  /** Awaited inside the request, so a test can hold a refresh open while a sibling queues. */
  gate?: () => Promise<void>
}

/**
 * A token API whose refresh rotates against the jar: it counts every request, and a successful
 * one writes a new expiry (now + lifetime) and the markers, as the real server's `Set-Cookie`
 * would. Override `sendRefreshAccessTokenRequest` to script a failure.
 */
export function makeJarApi(jar: FakeJar, { clock, lifetimeMs = 30 * 60_000, setsExpiry = true, gate }: JarApiOptions): FakeApi {
  const api = makeFakeApi();
  api.sendRefreshAccessTokenRequest.mockImplementation(async () => {
    await gate?.();
    if (!jar.hasRefresh) {
      return { success: false, error: RefreshErrorResults.Unauthorized };
    }
    jar.present = true;
    const expiresAtMs = clock.now() + lifetimeMs;
    if (setsExpiry) {
      jar.expiresAtMs = expiresAtMs;
    }
    return { success: true, value: { refreshAfter: new Date(expiresAtMs).toISOString() } };
  });
  return api;
}

/** The jar as the marker adapter sees it: three cookies, written as the server writes them. */
function cookiePortOver(jar: FakeJar): CookieJarPort {
  const { hasAccessToken, hasRefreshToken, accessTokenExpiry } = defaultIdentityCookieNames;
  return {
    read: name =>
      name === hasAccessToken
        ? (jar.present ? "true" : undefined)
        : name === hasRefreshToken
          ? (jar.hasRefresh ? "true" : undefined)
          : name === accessTokenExpiry && jar.expiresAtMs !== null ? String(jar.expiresAtMs) : undefined,
    expire(name) {
      if (name === hasAccessToken) {
        jar.present = false;
      }
      else if (name === hasRefreshToken) {
        jar.hasRefresh = false;
      }
      else if (name === accessTokenExpiry) {
        jar.expiresAtMs = null;
      }
    },
    notify() {},
  };
}

/** The store methods a spec asserts on are spies that still do the real work. */
const spiedMethods = [
  "setAuthenticating",
  "setAuthenticated",
  "setAnonymous",
  "setExpired",
  "applyExpiry",
  "adoptSharedExpiry",
  "clearToken",
  "syncTokens",
] as const;

export type JarStore = IdentitySessionStore & {
  [Method in typeof spiedMethods[number]]: ReturnType<typeof vi.fn<IdentitySessionStore[Method]>>
} & {
  /** Test-only alias of `readAccessToken()`, from before the store had one. */
  accessCookie: { readonly value: AccessTokenView }
};

/**
 * A real store over the shared jar, built from the real state, adapter and join, with spies on
 * its methods. Its token view is a snapshot of the jar refreshed only by `syncTokens()`: until
 * something syncs, `readAccessToken()` keeps showing what it saw last, however far the jar has
 * moved on. That staleness is the point.
 */
export function makeJarStore(jar: FakeJar): JarStore {
  const tokens = jarBackend === "localStorage"
    ? createWebStorageTokens({ storage: localStorage, keys: storageKeys })
    : createCookieMarkerTokens({ names: defaultIdentityCookieNames, jar: cookiePortOver(jar) });
  const state = createSessionState();
  state.setAnonymous();
  const real = createIdentitySessionStore({ state, tokens });

  const store: Record<string, unknown> = { ...real };
  for (const method of spiedMethods) {
    store[method] = vi.fn(real[method] as (...args: never[]) => unknown);
  }
  Object.defineProperty(store, "accessCookie", { get: () => ({ value: real.readAccessToken() }) });
  return store as unknown as JarStore;
}

export interface Tab {
  store: ReturnType<typeof makeJarStore>
  session: ReturnType<typeof createIdentitySession>
  exchange: CrossTabExchange
}

export interface TabOptions {
  jar: FakeJar
  /** Share one lock across tabs; `undefined` models a browser without Web Locks. */
  locks: LockManagerLike | undefined
  api: FakeApi
  clock: FakeClock
}

/** One tab of the browser profile: its own store and session over the shared jar, lock and API. */
export function makeTab({ jar, locks, api, clock }: TabOptions): Tab {
  const store = makeJarStore(jar);
  const exchange = createCrossTabExchange({
    locks,
    lockName: identityLockName(),
    now: clock.now,
    reloadTokens: store.syncTokens,
    readAccessToken: store.readAccessToken,
  });
  const session = createIdentitySession({
    store,
    api: api as unknown as Parameters<typeof createIdentitySession>[0]["api"],
    fetchUser: vi.fn(),
    crossTab: exchange,
  });
  return { store, session, exchange };
}
