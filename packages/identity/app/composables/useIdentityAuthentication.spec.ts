import { beforeEach, describe, expect, it, vi } from "vitest";

import { cookieSeeds, resetNuxtAppStub } from "../../test/nuxtApp";
import { defaultIdentityCookieNames } from "../config";
import { createNuxtSessionStore } from "./createNuxtSessionStore";
import type { IdentityApi } from "../types/identityApi";
import type { IdentityUser } from "../types/user";
import { createIdentitySessionStore } from "../session/identitySessionStore";
import { createSessionState } from "../session/sessionState";
import { createInMemoryTokens } from "../session/tokenAdapters";
import { noopIdentityLogger } from "../utils/logger";

import { useIdentityAuthentication } from "./useIdentityAuthentication";
import type { UseIdentityAuthenticationOptions } from "./useIdentityAuthentication";

function makeApi(overrides: Partial<IdentityApi> = {}): IdentityApi {
  return {
    sendLoginRequest: vi.fn(),
    sendRefreshAccessTokenRequest: vi.fn(),
    sendLogoutRequest: vi.fn(),
    fetchUser: vi.fn().mockResolvedValue({ success: true, value: {} as IdentityUser }),
    ...overrides,
  };
}

function build(overrides: Partial<UseIdentityAuthenticationOptions> = {}) {
  return useIdentityAuthentication({
    api: makeApi(),
    logger: noopIdentityLogger,
    store: createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames }),
    crossTab: { lockName: "identity", locks: false },
    ...overrides,
  });
}

describe("useIdentityAuthentication", () => {
  beforeEach(() => resetNuxtAppStub());

  it("is memoised per app", () => {
    expect(build()).toBe(build());
  });

  it("shares one bootstrap round-trip across separately obtained services", async () => {
    const fetchUser = vi.fn().mockResolvedValue({ success: true, value: {} as IdentityUser });
    const api = makeApi({ fetchUser });
    cookieSeeds["has_acc_tkn"] = "true";

    // A second service instance would carry its own single-flight latch, quietly
    // reintroducing the duplicate `me` call the latch exists to prevent.
    await Promise.all([
      build({ api }).bootstrap(),
      build({ api }).bootstrap(),
    ]);

    expect(fetchUser).toHaveBeenCalledTimes(1);
  });

  it("asks the API it was given for the user", async () => {
    const fetchUser = vi.fn().mockResolvedValue({ success: true, value: {} as IdentityUser });
    cookieSeeds["has_acc_tkn"] = "true";

    await build({ api: makeApi({ fetchUser }) }).bootstrap();

    expect(fetchUser).toHaveBeenCalledOnce();
  });

  it("logs through the logger it was given", async () => {
    const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
    cookieSeeds["has_acc_tkn"] = "true";

    await build({ logger }).bootstrap();

    expect(Object.values(logger).some(fn => fn.mock.calls.length > 0)).toBe(true);
  });

  it("takes the exchange lock under the name it was given, on the lock manager it was given", async () => {
    const names: string[] = [];
    const locks = {
      request: <T>(name: string, callback: () => Promise<T>) => {
        names.push(name);
        return callback();
      },
    };
    const api = makeApi({
      sendRefreshAccessTokenRequest: vi.fn().mockResolvedValue({ success: false, error: "x" }),
    });

    await build({ api, crossTab: { lockName: "my-lock", locks } })
      .refreshAccessToken()
      .catch(() => {});

    expect(names).toEqual(["my-lock"]);
  });

  it("takes no lock for a store whose tokens no other tab can see", async () => {
    const request = vi.fn();
    request.mockImplementation((_name: string, callback: () => Promise<unknown>) => callback());
    const api = makeApi({
      sendRefreshAccessTokenRequest: vi.fn().mockResolvedValue({ success: true, value: { refreshAfter: "2030-01-01T00:00:00.000Z" } }),
    });
    const store = createIdentitySessionStore({ state: createSessionState(), tokens: createInMemoryTokens() });

    await build({ api, store, crossTab: { lockName: "my-lock", locks: { request: request as never } } }).refreshAccessToken();

    expect(store.sharedAcrossTabs).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledOnce();
  });
});
