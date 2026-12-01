import { effectScope, ref } from "vue";
import type { Ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetNuxtAppStub, useNuxtApp } from "../../test/nuxtApp";

import { useIdentityKeepAlive } from "./useIdentityKeepAlive";

const SEC = 1_000;
const BASE = Date.parse("2030-01-01T00:00:00.000Z");

/** The seam `useIdentityInstance` leaves late-bindable, recorded instead of wired. */
function fakeInstance() {
  const keepAlive = {
    expiresAtMs: ref<number | null>(BASE + 60 * SEC),
    refreshSession: vi.fn().mockResolvedValue(undefined),
    expireSession: vi.fn().mockResolvedValue(undefined),
    setIdleSource: vi.fn<(source: Ref<boolean>) => void>(),
    setIdleRefreshDueHandler: vi.fn<(fn: () => void) => void>(),
    setExpiredHandler: vi.fn(),
    setPromptReloginHandler: vi.fn(),
  };
  (useNuxtApp() as Record<string, unknown>).$identityInstance = {
    viewer: { isAuthorized: ref(true) },
    session: { _keepAlive: keepAlive },
  };
  return keepAlive;
}

describe("useIdentityKeepAlive", () => {
  beforeEach(() => {
    resetNuxtAppStub();
    vi.useFakeTimers();
    vi.setSystemTime(BASE);
  });
  afterEach(() => vi.useRealTimers());

  function mount(timing: { keepAliveCountdownMs: number, idleAfterMs?: number }) {
    const keepAlive = fakeInstance();
    const openDialog = vi.fn();
    const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const scope = effectScope();
    scope.run(() => useIdentityKeepAlive({
      timing: { keepAliveSafetyMarginMs: SEC, idleAfterMs: 100, ...timing },
      logger,
      openDialog,
      closeDialog: vi.fn(),
    }));
    // The renewal falling due while the user is idle: the lifecycle calls this handler.
    const renewalDueWhileIdle = () => keepAlive.setIdleRefreshDueHandler.mock.calls[0]![0]();
    return { keepAlive, openDialog, logger, scope, renewalDueWhileIdle };
  }

  it("opens the dialog with a deadline from the countdown it was given", () => {
    const { openDialog, renewalDueWhileIdle, scope } = mount({ keepAliveCountdownMs: 7 * SEC });

    renewalDueWhileIdle();

    // 7s from now, not the token's own expiry at 60s.
    expect(openDialog).toHaveBeenCalledWith(BASE + 7 * SEC);
    scope.stop();
  });

  it("clamps a longer countdown inside the token expiry less the safety margin it was given", () => {
    const { openDialog, renewalDueWhileIdle, scope } = mount({ keepAliveCountdownMs: 600 * SEC });

    renewalDueWhileIdle();

    expect(openDialog).toHaveBeenCalledWith(BASE + 59 * SEC);
    scope.stop();
  });

  it("lets the countdown run out, and expires the session, on the countdown it was given", () => {
    const { keepAlive, renewalDueWhileIdle, scope } = mount({ keepAliveCountdownMs: 7 * SEC });

    renewalDueWhileIdle();
    vi.advanceTimersByTime(7 * SEC - 1);
    expect(keepAlive.expireSession).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(keepAlive.expireSession).toHaveBeenCalledWith("idle-timeout");
    scope.stop();
  });

  it("hands the instance an idle source that trips after the idleAfterMs it was given", () => {
    const { keepAlive, scope } = mount({ keepAliveCountdownMs: 7 * SEC, idleAfterMs: 1_000 });
    const idle = keepAlive.setIdleSource.mock.calls[0]![0];

    vi.advanceTimersByTime(999);
    expect(idle.value).toBe(false);
    vi.advanceTimersByTime(1);
    expect(idle.value).toBe(true);
    scope.stop();
  });

  it("logs through the logger it was given", () => {
    const { logger, renewalDueWhileIdle, scope } = mount({ keepAliveCountdownMs: 7 * SEC });

    renewalDueWhileIdle();

    expect(logger.debug).toHaveBeenCalledWith("Keep-alive dialog opened", expect.anything());
    scope.stop();
  });
});
