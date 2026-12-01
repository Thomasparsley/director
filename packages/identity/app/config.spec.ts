import { describe, expect, it, vi } from "vitest";

import { defaultIdentityCookieNames, defaultIdentityTiming, resolveIdentityOptions } from "./config";
import { identityLockName } from "./session/crossTabExchange";
import type { IdentityApi, IdentityChallengeApi } from "./types/identityApi";
import type { IdentityPasskeyApi, PasskeyCeremony } from "./types/passkeyApi";
import { noopIdentityLogger } from "./utils/logger";

function makeApi(): IdentityApi {
  return {
    sendLoginRequest: vi.fn(),
    sendRefreshAccessTokenRequest: vi.fn(),
    sendLogoutRequest: vi.fn(),
    fetchUser: vi.fn(),
  };
}

describe("resolveIdentityOptions", () => {
  it("falls back to the default timing and cookie names", () => {
    const options = resolveIdentityOptions({ api: makeApi() });

    expect(options.timing).toEqual(defaultIdentityTiming);
    expect(options.cookies).toEqual(defaultIdentityCookieNames);
  });

  it("merges partial timing and cookie overrides over the defaults", () => {
    const options = resolveIdentityOptions({
      api: makeApi(),
      timing: { idleAfterMs: 1_000 },
      cookies: { hasAccessToken: "custom_acc" },
    });

    expect(options.timing.idleAfterMs).toBe(1_000);
    expect(options.timing.refreshLeadMs).toBe(defaultIdentityTiming.refreshLeadMs);
    expect(options.cookies.hasAccessToken).toBe("custom_acc");
    expect(options.cookies.hasRefreshToken).toBe(defaultIdentityCookieNames.hasRefreshToken);
  });

  it("keeps `api` as the plain object the app passed, not a factory's product", () => {
    const api = makeApi();

    expect(resolveIdentityOptions({ api }).api).toBe(api);
  });

  it("hands the optional seams through untouched, and leaves them undefined when omitted", () => {
    const challengeApi = {} as IdentityChallengeApi;
    const passkeyApi = {} as IdentityPasskeyApi;
    const passkeyCeremony = {} as PasskeyCeremony;
    const permissions = { hasFullAccess: () => true };

    const full = resolveIdentityOptions({ api: makeApi(), challengeApi, passkeyApi, passkeyCeremony, permissions });
    const bare = resolveIdentityOptions({ api: makeApi() });

    expect(full.challengeApi).toBe(challengeApi);
    expect(full.passkeyApi).toBe(passkeyApi);
    expect(full.passkeyCeremony).toBe(passkeyCeremony);
    expect(full.permissions).toBe(permissions);
    expect(bare.challengeApi).toBeUndefined();
    expect(bare.passkeyApi).toBeUndefined();
    expect(bare.passkeyCeremony).toBeUndefined();
    expect(bare.permissions).toBeUndefined();
  });

  it("is silent without a logger and uses the app's logger factory when given one", () => {
    const logger = vi.fn(() => noopIdentityLogger);

    expect(resolveIdentityOptions({ api: makeApi() }).logger("Identity:Auth")).toBe(noopIdentityLogger);
    expect(resolveIdentityOptions({ api: makeApi(), logger }).logger).toBe(logger);
  });

  it("defaults the cross-tab lock name and leaves the lock manager to the browser", () => {
    const options = resolveIdentityOptions({ api: makeApi() });

    expect(options.crossTab).toEqual({ lockName: identityLockName(), locks: undefined });
  });

  it("takes the cross-tab lock name and lock manager from the options, including `false`", () => {
    const locks = { request: vi.fn() };

    expect(resolveIdentityOptions({ api: makeApi(), crossTab: { lockName: "mine", locks } }).crossTab)
      .toEqual({ lockName: "mine", locks });
    expect(resolveIdentityOptions({ api: makeApi(), crossTab: { locks: false } }).crossTab.locks).toBe(false);
  });
});

describe("resolveIdentityOptions: keepAlive", () => {
  const api = () => ({ api: makeApi() });

  it("is off unless the app opts in", () => {
    expect(resolveIdentityOptions(api()).keepAlive).toBeUndefined();
  });

  it("takes the keep-alive timing from `timing` for `true`", () => {
    const options = resolveIdentityOptions({
      ...api(),
      timing: { keepAliveCountdownMs: 11, keepAliveSafetyMarginMs: 22, idleAfterMs: 33 },
      keepAlive: true,
    });

    expect(options.keepAlive).toEqual({ keepAliveCountdownMs: 11, keepAliveSafetyMarginMs: 22, idleAfterMs: 33 });
  });

  it("lets an object override any of the three, over `timing` and the defaults", () => {
    const options = resolveIdentityOptions({ ...api(), timing: { idleAfterMs: 33 }, keepAlive: { keepAliveCountdownMs: 5 } });

    expect(options.keepAlive).toEqual({
      keepAliveCountdownMs: 5,
      keepAliveSafetyMarginMs: defaultIdentityTiming.keepAliveSafetyMarginMs,
      idleAfterMs: 33,
    });
  });

  it("leaves the browser's lock manager unresolved: `crossTab.locks` stays undefined", () => {
    expect(resolveIdentityOptions(api()).crossTab.locks).toBeUndefined();
    expect(resolveIdentityOptions({ ...api(), crossTab: { locks: false } }).crossTab.locks).toBe(false);
  });
});
