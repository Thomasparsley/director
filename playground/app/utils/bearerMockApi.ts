import { LoginErrorResults, RefreshErrorResults } from "#layers/director-identity/app/kit/errors";
import type { BearerTokens } from "#layers/director-identity/app/kit/session";
import type { IdentityApi } from "#layers/director-identity/app/kit/transport";

/**
 * An in-browser fake of a bearer-token backend, for the playground's second instance. Unlike the
 * cookie mock, it writes no cookie: a login hands the token to the app (here, this function), and
 * the app puts it into the in-memory adapter. Sign in with `bearer` / `bearer`.
 *
 * There is no refresh endpoint: a bearer token lasts until it expires or the page is reloaded.
 */
const TOKEN_LIFETIME_MS = 30 * 60_000;
const SIMULATED_LATENCY_MS = 100;

const bearerUser = {
  name: "Bearer User",
  email: "bearer@example.com",
};

function simulateLatency(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, SIMULATED_LATENCY_MS));
}

export function makeBearerMockApi(tokens: BearerTokens): IdentityApi {
  return {
    sendLoginRequest: async (credentials) => {
      await simulateLatency();
      const identifier = "username" in credentials ? credentials.username : credentials.email;
      if (identifier !== "bearer" || credentials.password !== "bearer") {
        return { success: false, error: LoginErrorResults.InvalidCredentials };
      }
      const expiresAtMs = Date.now() + TOKEN_LIFETIME_MS;
      tokens.setTokens({ accessToken: "bearer-access-token", expiresAtMs });
      return { success: true, value: { status: "OK", refreshAfter: new Date(expiresAtMs).toISOString() } };
    },

    sendRefreshAccessTokenRequest: async () => ({ success: false, error: RefreshErrorResults.Unauthorized }),

    sendLogoutRequest: async () => {},

    fetchUser: async () => {
      await simulateLatency();
      if (!tokens.getAccessToken()) {
        return { success: false, error: LoginErrorResults.IsNotAuthorizedForUserData };
      }
      return { success: true, value: bearerUser };
    },
  };
}
