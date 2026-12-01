import { vi } from "vitest";
import { computed, ref } from "vue";

import { createCrossTabExchange, identityLockName } from "../crossTabExchange";
import type { AccessTokenView, CrossTabExchange, LockManagerLike } from "../crossTabExchange";
import { RefreshErrorResults } from "../../errors/identityApiErrors";
import { createIdentitySession } from "../sessionService";

import { makeFakeApi, makeFakeStore } from "./sessionDoubles";
import type { FakeApi, FakeStore } from "./sessionDoubles";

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

export function makeFakeJar(initial: Partial<FakeJar> = {}): FakeJar {
  return { present: true, hasRefresh: true, expiresAtMs: null, ...initial };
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

/**
 * A fake store whose cookie view is a snapshot of the jar, refreshed only by `reloadCookie()`,
 * like the real store's refs: until something reloads, `accessCookie` keeps showing what it saw
 * last, however far the jar has moved on. That staleness is the point.
 */
export function makeJarStore(jar: FakeJar): FakeStore & { accessCookie: { value: AccessTokenView } } {
  const store = makeFakeStore();
  const seen = ref<AccessTokenView>({ present: jar.present, expiresAtMs: jar.expiresAtMs });

  function sync(): void {
    seen.value = { present: jar.present, expiresAtMs: jar.expiresAtMs };
    store.setHasToken(jar.present);
    store.setHasRefreshToken(jar.hasRefresh);
  }

  store.reloadCookie.mockImplementation(sync);
  store.reloadExpiryCookie.mockImplementation(sync);
  store.adoptSharedExpiry.mockImplementation(() => {
    sync();
    if (seen.value.expiresAtMs !== null) {
      store.expiresAtMs.value = seen.value.expiresAtMs;
    }
  });
  const applyExpiry = store.applyExpiry.getMockImplementation()!;
  store.applyExpiry.mockImplementation((iso: string) => {
    sync();
    applyExpiry(iso);
  });
  sync();

  return Object.assign(store, { accessCookie: computed(() => seen.value) });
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
    reloadTokens: () => store.reloadCookie(),
    readAccessToken: () => store.accessCookie.value,
  });
  const session = createIdentitySession({
    store: store as unknown as Parameters<typeof createIdentitySession>[0]["store"],
    api: api as unknown as Parameters<typeof createIdentitySession>[0]["api"],
    fetchUser: vi.fn(),
    crossTab: exchange,
  });
  return { store, session, exchange };
}
