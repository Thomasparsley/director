import { effectScope } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { deferredRefresh, resetNuxtAppStub } from "../../test/nuxtApp";
import { defaultIdentityCookieNames, defaultIdentityTiming } from "../config";
import { createNuxtSessionStore } from "./createNuxtSessionStore";
import { noopIdentityLogger } from "../utils/logger";

import { bindWakeSignals } from "./bindWakeSignals";
import { useIdentityTokenLifecycle } from "./useIdentityTokenLifecycle";

const MIN = 60_000;
const BASE = Date.parse("2030-01-01T00:00:00.000Z");

function markTokensPresent(): void {
  document.cookie = `${defaultIdentityCookieNames.hasAccessToken}=true; Path=/`;
  document.cookie = `${defaultIdentityCookieNames.hasRefreshToken}=true; Path=/`;
}

function expireJar(): void {
  for (const name of Object.values(defaultIdentityCookieNames)) {
    document.cookie = `${name}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  }
}

describe("useIdentityTokenLifecycle", () => {
  beforeEach(() => {
    resetNuxtAppStub();
    deferredRefresh.enabled = true;
    expireJar();
    vi.useFakeTimers();
    vi.setSystemTime(BASE);
  });
  afterEach(() => {
    vi.useRealTimers();
    expireJar();
  });

  function build(timing: Partial<typeof defaultIdentityTiming>, refresh = vi.fn().mockResolvedValue(undefined)) {
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    markTokensPresent();
    store.applyExpiry(new Date(BASE + 10 * MIN).toISOString());
    const scope = effectScope();
    const lifecycle = scope.run(() => useIdentityTokenLifecycle({
      store,
      timing: { ...defaultIdentityTiming, ...timing },
      logger: noopIdentityLogger,
      refresh,
      recoverSession: vi.fn(),
    }))!;
    // The wake listeners are their own block now; an app binds them beside the lifecycle.
    scope.run(() => bindWakeSignals(lifecycle, { document, window }));
    return { lifecycle, refresh, store, scope };
  }

  it("renews refreshLeadMs before expiry, with the lead it was given", async () => {
    const { lifecycle, refresh, scope } = build({ refreshLeadMs: 3 * MIN });

    lifecycle.resume();
    await vi.advanceTimersByTimeAsync(7 * MIN - 1);
    expect(refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledOnce();
    scope.stop();
  });

  it("floors the delay at the refreshMinDelayMs it was given", async () => {
    const { lifecycle, refresh, scope } = build({ refreshLeadMs: 20 * MIN, refreshMinDelayMs: 42_000 });

    lifecycle.resume();
    await vi.advanceTimersByTimeAsync(41_999);
    expect(refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledOnce();
    scope.stop();
  });

  it("settles through the store it was given when a wake finds the token gone", async () => {
    const { lifecycle, refresh, store, scope } = build({ refreshLeadMs: 3 * MIN });
    store.setAuthenticated({ name: "a" } as never);

    lifecycle.resume();
    expireJar();
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);

    expect(refresh).not.toHaveBeenCalled();
    expect(store.status.value).toBe("anonymous");
    scope.stop();
  });
});
