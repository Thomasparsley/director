import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetNuxtAppStub } from "../../test/nuxtApp";
import { defaultIdentityCookieNames, defaultIdentityTiming } from "../config";
import { IdentityNotConfiguredError } from "../errors/identityError";
import type { IdentityApi } from "../types/identityApi";

import { resolveIdentityOptionsFromAppConfig } from "./resolveIdentityOptionsFromAppConfig";

function makeApi(): IdentityApi {
  return {
    sendLoginRequest: vi.fn(),
    sendRefreshAccessTokenRequest: vi.fn(),
    sendLogoutRequest: vi.fn(),
    fetchUser: vi.fn(),
  };
}

describe("resolveIdentityOptionsFromAppConfig", () => {
  beforeEach(() => resetNuxtAppStub());

  it("throws a descriptive error when `identity.api` is not set", () => {
    expect(() => resolveIdentityOptionsFromAppConfig()).toThrowError(IdentityNotConfiguredError);
    expect(() => resolveIdentityOptionsFromAppConfig()).toThrowError(/identity\.api/);
  });

  it("resolves `identity` from app config with the defaults applied", () => {
    const api = makeApi();
    resetNuxtAppStub({ identity: { api } });

    const options = resolveIdentityOptionsFromAppConfig();

    expect(options.api).toBe(api);
    expect(options.timing).toEqual(defaultIdentityTiming);
    expect(options.cookies).toEqual(defaultIdentityCookieNames);
  });

  it("merges the app's overrides, as `resolveIdentityOptions` does", () => {
    resetNuxtAppStub({
      identity: { api: makeApi(), timing: { idleAfterMs: 1_000 }, cookies: { hasAccessToken: "my_acc" } },
    });

    const options = resolveIdentityOptionsFromAppConfig();

    expect(options.timing.idleAfterMs).toBe(1_000);
    expect(options.cookies.hasAccessToken).toBe("my_acc");
  });
});
