import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { aUser, makeFakeApi } from "./__testing__/sessionDoubles";
import { createIdentitySessionStore } from "./identitySessionStore";
import { createIdentitySession } from "./sessionService";
import { createSessionState } from "./sessionState";
import { createTokenLifecycle } from "./tokenLifecycle";
import { createInMemoryTokens, createWebStorageTokens } from "./tokenAdapters";

const MIN = 60_000;
const BASE = Date.parse("2030-01-01T00:00:00.000Z");

// An app that holds its own tokens writes the expiry with the token when its API call lands. A
// later refresh reports a newer `refreshAfter`, and the tab's expiry has to follow it. The shared
// expiry used to win unconditionally, so the stale one kept the lifecycle scheduling a renewal
// for a moment already past: a refresh every `refreshMinDelayMs`, forever.
describe("a refresh over a store the app writes", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(BASE);
  });
  afterEach(() => vi.useRealTimers());

  function build(tokens: ReturnType<typeof createInMemoryTokens>) {
    const store = createIdentitySessionStore({ state: createSessionState(), tokens });
    const api = makeFakeApi();
    api.sendRefreshAccessTokenRequest.mockImplementation(async () => ({
      success: true,
      value: { refreshAfter: new Date(Date.now() + 30 * MIN).toISOString() },
    }));
    const session = createIdentitySession({
      store,
      api: api as unknown as Parameters<typeof createIdentitySession>[0]["api"],
      fetchUser: vi.fn().mockResolvedValue({ success: true, value: aUser }),
    });
    const lifecycle = createTokenLifecycle({
      now: () => Date.now(),
      setTimer: (cb, ms) => setTimeout(cb, ms),
      clearTimer: h => clearTimeout(h as ReturnType<typeof setTimeout>),
      sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
      getExpiryMs: () => store.expiresAtMs.value,
      hasToken: () => store.hasAccessToken.value,
      reloadCookie: () => store.syncTokens(),
      reloadExpiry: () => store.syncTokens(),
      refresh: session.refreshAccessToken,
      onExpired: () => {},
      config: { leadMs: 2 * MIN, minDelayMs: 5_000, maxRetries: 1, retryBaseMs: 1_000 },
    });
    return { store, api, lifecycle };
  }

  it("moves the expiry to the refreshed one and does not loop, over an in-memory store", async () => {
    const tokens = createInMemoryTokens();
    // The expiry the app wrote at login: 3 minutes out, and soon stale.
    tokens.setTokens({ accessToken: "a", refreshToken: "r", expiresAtMs: BASE + 3 * MIN });
    const { store, api, lifecycle } = build(tokens);

    lifecycle.resume();
    // The first renewal falls due 2 minutes before that expiry, i.e. 1 minute in.
    await vi.advanceTimersByTimeAsync(MIN);
    expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledOnce();
    expect(store.expiresAtMs.value).toBe(BASE + MIN + 30 * MIN);

    // Twenty minutes later it has still renewed exactly once: the next one is due ~27 minutes in.
    await vi.advanceTimersByTimeAsync(20 * MIN);
    expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledOnce();
    lifecycle.pause();
  });

  it("does the same over web storage", async () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    };
    const tokens = createWebStorageTokens({ storage, keys: { accessToken: "a", refreshToken: "r", accessTokenExpiry: "e" } });
    tokens.setTokens({ accessToken: "a", refreshToken: "r", expiresAtMs: BASE + 3 * MIN });
    const { store, api, lifecycle } = build(tokens);

    lifecycle.resume();
    await vi.advanceTimersByTimeAsync(MIN);
    await vi.advanceTimersByTimeAsync(20 * MIN);

    expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledOnce();
    expect(store.expiresAtMs.value).toBe(BASE + MIN + 30 * MIN);
    lifecycle.pause();
  });

  it("still prefers a shared expiry that is later than the tab's own", () => {
    const tokens = createInMemoryTokens();
    const store = createIdentitySessionStore({ state: createSessionState(), tokens });
    tokens.setTokens({ accessToken: "a", expiresAtMs: BASE + 60 * MIN });

    store.applyExpiry(new Date(BASE + 10 * MIN).toISOString());

    expect(store.expiresAtMs.value).toBe(BASE + 60 * MIN);
  });
});
