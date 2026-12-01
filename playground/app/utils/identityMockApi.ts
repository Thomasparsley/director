import { resolveIdentityOptions } from "#layers/director-identity/app/kit/config";
import { LoginErrorResults, RefreshErrorResults } from "#layers/director-identity/app/kit/errors";
import type { IdentityApi } from "#layers/director-identity/app/kit/transport";

// The marker cookie names the instance reads, taken from the same resolver the plugin runs, so
// the mock (which plays the server and writes them) cannot drift from the layer.
const cookieNames = resolveIdentityOptions({ api: {} as IdentityApi }).cookies;

/**
 * An in-browser fake of an identity backend so the playground can demo the layer
 * without a server. It plays the server's part of the contract: on login it writes
 * the JS-readable marker cookies a real backend would set next to its httpOnly
 * tokens, and `fetchUser` answers from that cookie — so the session survives a
 * reload exactly like a real one. Sign in with `demo` / `demo`.
 */
const TOKEN_LIFETIME_MS = 30 * 60_000;

// A real backend answers over the network, so the client bootstrap can never settle
// the session in the middle of hydration. This mock would — it resolves in a
// microtask — and the repaint mid-hydration trips Vue's mismatch warning (which the
// E2E console guard rightly fails on). The latency keeps the mock honest, and makes
// the "authenticating" state visible in the demo as a bonus.
const SIMULATED_LATENCY_MS = 150;

function simulateLatency(ms = SIMULATED_LATENCY_MS): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// A refresh is slow enough that a sibling tab clicking "at the same moment" is certain to queue
// behind it, so the cross-tab E2E does not depend on scheduler luck.
const REFRESH_LATENCY_MS = 500;

/**
 * How many refresh requests this browser profile has sent. `localStorage` is shared by every tab
 * of the origin, so the cross-tab E2E reads one number however many pages it opened.
 */
export const REFRESH_CALLS_KEY = "identity-mock:refresh-calls";

function countRefreshCall(): void {
  if (import.meta.server) {
    return;
  }
  localStorage.setItem(REFRESH_CALLS_KEY, String(Number(localStorage.getItem(REFRESH_CALLS_KEY) ?? 0) + 1));
}

const demoUser = {
  name: "Demo User",
  email: "demo@example.com",
};

function refreshAfter(): string {
  return new Date(Date.now() + TOKEN_LIFETIME_MS).toISOString();
}

function readCookie(name: string): string | undefined {
  if (import.meta.server) {
    return undefined;
  }
  const match = document.cookie
    .split("; ")
    .find(entry => entry.startsWith(`${name}=`));
  return match?.slice(name.length + 1);
}

function hasSession(): boolean {
  return readCookie(cookieNames.hasAccessToken) === "true";
}

function writeMarkerCookies(present: boolean): void {
  if (import.meta.server) {
    return;
  }
  const attributes = present ? "path=/" : "path=/; max-age=0";
  document.cookie = `${cookieNames.hasAccessToken}=true; ${attributes}`;
  document.cookie = `${cookieNames.hasRefreshToken}=true; ${attributes}`;
  // The expiry the real server also publishes (epoch ms), so the demo and the E2E run exercise
  // the expiry-cookie path instead of the refreshAfter fallback.
  document.cookie = `${cookieNames.accessTokenExpiry}=${Date.now() + TOKEN_LIFETIME_MS}; ${attributes}`;
}

export function makeIdentityMockApi(): IdentityApi {
  return {
    sendLoginRequest: async (credentials) => {
      await simulateLatency();
      const identifier = "username" in credentials ? credentials.username : credentials.email;
      if (identifier !== "demo" || credentials.password !== "demo") {
        return { success: false, error: LoginErrorResults.InvalidCredentials };
      }
      writeMarkerCookies(true);
      return { success: true, value: { status: "OK", refreshAfter: refreshAfter() } };
    },

    sendRefreshAccessTokenRequest: async () => {
      countRefreshCall();
      await simulateLatency(REFRESH_LATENCY_MS);
      if (!hasSession()) {
        return { success: false, error: RefreshErrorResults.Unauthorized };
      }
      writeMarkerCookies(true);
      return { success: true, value: { refreshAfter: refreshAfter() } };
    },

    sendLogoutRequest: async () => {
      writeMarkerCookies(false);
    },

    fetchUser: async () => {
      await simulateLatency();

      // This backend lives in the browser, so on the server it cannot answer at all —
      // and saying so matters. The layer reads `IsNotAuthorizedForUserData` as the API
      // *answering* "this identifies nobody", which settles the session anonymous even
      // during SSR; returning it here would server-render a sign-in form at every
      // signed-in visitor. `ServerUnavailable` is the honest code: nothing was learned,
      // the session stays `unknown`, and the client asks again after hydration.
      if (import.meta.server) {
        return { success: false, error: LoginErrorResults.ServerUnavailable };
      }

      if (!hasSession()) {
        return { success: false, error: LoginErrorResults.IsNotAuthorizedForUserData };
      }
      return { success: true, value: demoUser };
    },
  };
}
