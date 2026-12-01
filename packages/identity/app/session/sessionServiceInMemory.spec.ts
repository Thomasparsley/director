import { describe, expect, it, vi } from "vitest";

import { RefreshErrorResults } from "../errors/identityApiErrors";

import { aUser, makeFakeApi } from "./__testing__/sessionDoubles";
import { createIdentitySessionStore } from "./identitySessionStore";
import { createIdentitySession } from "./sessionService";
import { createSessionState } from "./sessionState";
import { createInMemoryTokens } from "./tokenAdapters";

// The session machine over a bearer-token store, with no Nuxt app and no cookie anywhere: the app
// that holds the token writes it into the adapter when its API call lands.
function setup() {
  const tokens = createInMemoryTokens();
  const store = createIdentitySessionStore({ state: createSessionState(), tokens });
  const api = makeFakeApi();
  const fetchUser = vi.fn().mockResolvedValue({ success: true, value: aUser });
  const session = createIdentitySession({
    store,
    api: api as unknown as Parameters<typeof createIdentitySession>[0]["api"],
    fetchUser,
  });
  return { tokens, store, api, fetchUser, session };
}

describe("createIdentitySession over an in-memory store", () => {
  it("logs in, takes the expiry from refreshAfter and loads the user", async () => {
    const { tokens, store, api, session } = setup();
    api.sendLoginRequest.mockImplementation(async () => {
      tokens.setTokens({ accessToken: "a", refreshToken: "r" });
      return { success: true, value: { status: "OK", refreshAfter: "2030-01-01T00:00:00.000Z" } };
    });

    const result = await session.login({ username: "u", password: "p" });

    expect(result).toEqual({ success: true, value: { status: "OK" } });
    expect(store.isAuthorized.value).toBe(true);
    expect(store.hasAccessToken.value).toBe(true);
    expect(store.expiresAtMs.value).toBe(Date.parse("2030-01-01T00:00:00.000Z"));
  });

  it("does not ask for the user while no token is held", async () => {
    const { fetchUser, session } = setup();

    const result = await session.fetchMe();

    expect(result.success).toBe(false);
    expect(fetchUser).not.toHaveBeenCalled();
  });

  it("logs out: the tokens, the refresh token included, and the user are gone", async () => {
    const { tokens, store, api, session } = setup();
    tokens.setTokens({ accessToken: "a", refreshToken: "r", expiresAtMs: 5 });
    store.setAuthenticated(aUser);

    await session.logout();

    expect(api.sendLogoutRequest).toHaveBeenCalledOnce();
    expect(store.hasAccessToken.value).toBe(false);
    expect(store.hasRefreshToken.value).toBe(false);
    expect(store.status.value).toBe("anonymous");
  });

  it("renews without a lock: one request per call, since nothing is shared", async () => {
    const { tokens, store, api, session } = setup();
    tokens.setTokens({ accessToken: "a", refreshToken: "r" });
    api.sendRefreshAccessTokenRequest.mockResolvedValue({ success: true, value: { refreshAfter: "2030-01-01T00:00:00.000Z" } });

    await Promise.all([session.refreshAccessToken(), session.refreshAccessToken()]);

    expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(2);
    expect(store.expiresAtMs.value).toBe(Date.parse("2030-01-01T00:00:00.000Z"));
  });

  it("settles expired and drops the tokens when the refresh is rejected", async () => {
    const { tokens, store, api, session } = setup();
    tokens.setTokens({ accessToken: "a", refreshToken: "r" });
    api.sendRefreshAccessTokenRequest.mockResolvedValue({ success: false, error: RefreshErrorResults.Unauthorized });

    await session.refreshAccessToken();

    expect(store.status.value).toBe("expired");
    expect(store.expiredReason.value).toBe("refresh-rejected");
    expect(store.hasRefreshToken.value).toBe(false);
  });

  it("settles expired on a final Missing without clearing the tokens", async () => {
    const { tokens, store, api, session } = setup();
    tokens.setTokens({ accessToken: "a", refreshToken: "r" });
    api.sendRefreshAccessTokenRequest.mockResolvedValue({ success: false, error: RefreshErrorResults.Missing });

    await session.refreshAccessToken();

    expect(store.status.value).toBe("expired");
    expect(store.hasRefreshToken.value).toBe(true);
    expect(store.hasAccessToken.value).toBe(true);
  });
});
