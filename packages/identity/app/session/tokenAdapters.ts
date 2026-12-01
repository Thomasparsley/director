/**
 * Three ways to discover whether a token exists, behind one contract (`IdentityTokens`).
 *
 * - `createCookieMarkerTokens`: today's behaviour. The server owns the tokens in HttpOnly cookies
 *   and leaves JS-readable markers beside them (presence, and the access token's expiry).
 * - `createInMemoryTokens`: the app holds a bearer token in a JS variable. Nothing is shared.
 * - `createWebStorageTokens`: the same over `localStorage` (shared across tabs) or
 *   `sessionStorage` (not).
 *
 * Tier 0: the jar and the storage are passed in; nothing here touches a browser global except
 * the `localStorage` identity check in `createWebStorageTokens`, guarded.
 */
import { computed, ref } from "vue";

import { parseAccessTokenCookie, parseBooleanCookie, parseEpochMsCookie } from "../core/cookieValue";
import type { IdentityCookieNames } from "../config";

import type { AccessTokenView, CookieJarPort, IdentityTokens } from "./storeContract";

export interface CookieMarkerTokensOptions {
  /** The marker cookies to read. */
  names: IdentityCookieNames
  jar: CookieJarPort
}

/**
 * Presence from the three marker cookies. Reads go through the jar, so a reactive jar (the Nuxt
 * one) keeps the view live and a plain one is re-read on `sync()`.
 */
export function createCookieMarkerTokens({ names, jar }: CookieMarkerTokensOptions): IdentityTokens {
  // Bumped on every sync/clear so a jar whose `read` is not reactive still recomputes.
  const version = ref(0);
  const read = (name: string): string | undefined => {
    void version.value;
    return jar.read(name);
  };
  const cookieNames = [names.hasAccessToken, names.hasRefreshToken, names.accessTokenExpiry];

  // Read each cookie once up front: a jar that creates its refs lazily (the Nuxt one) must do it
  // now, while its context is active, not on the first read from an event handler.
  for (const name of cookieNames) {
    jar.read(name);
  }

  const accessView = computed(() => parseAccessTokenCookie(read(names.hasAccessToken), read(names.accessTokenExpiry)));
  const hasRefreshToken = computed(() => parseBooleanCookie(read(names.hasRefreshToken)));
  const sharedExpiryMs = computed(() => parseEpochMsCookie(read(names.accessTokenExpiry)));
  // Take the first view now, so a jar that is not reactive reports what it held at creation
  // and moves on only at the next `sync()`, however late the first read comes.
  void [accessView.value, hasRefreshToken.value, sharedExpiryMs.value];

  return {
    sharedAcrossTabs: true,
    hasAccessToken: computed(() => accessView.value.present),
    hasRefreshToken,
    sharedExpiryMs,

    sync() {
      for (const name of cookieNames) {
        jar.notify(name);
      }
      version.value++;
    },

    readAccessToken: () => accessView.value,

    clear() {
      for (const name of cookieNames) {
        jar.expire(name);
      }
      version.value++;
    },
  };
}

/** What an app that holds its own tokens writes into an adapter. `undefined` leaves a field alone, `null` clears it. */
export interface BearerTokenUpdate {
  accessToken?: string | null
  refreshToken?: string | null
  /** The access token's expiry as epoch milliseconds. */
  expiresAtMs?: number | null
}

export interface BearerTokens extends IdentityTokens {
  getAccessToken: () => string | undefined
  getRefreshToken: () => string | undefined
  setTokens: (update: BearerTokenUpdate) => void
}

function viewOf(token: string | undefined, expiresAtMs: number | null): AccessTokenView {
  return { present: token !== undefined && token !== "", expiresAtMs };
}

/** The token lives in this JS realm. `sync()` does nothing and `sharedAcrossTabs` is false. */
export function createInMemoryTokens(): BearerTokens {
  const accessToken = ref<string | undefined>();
  const refreshToken = ref<string | undefined>();
  const expiresAtMs = ref<number | null>(null);
  const view = computed(() => viewOf(accessToken.value, expiresAtMs.value));

  return {
    sharedAcrossTabs: false,
    hasAccessToken: computed(() => view.value.present),
    hasRefreshToken: computed(() => viewOf(refreshToken.value, null).present),
    sharedExpiryMs: computed(() => expiresAtMs.value),
    expiryWrittenByApp: true,
    sync() {},
    readAccessToken: () => view.value,
    clear() {
      accessToken.value = undefined;
      refreshToken.value = undefined;
      expiresAtMs.value = null;
    },
    getAccessToken: () => accessToken.value,
    getRefreshToken: () => refreshToken.value,
    setTokens(update) {
      if (update.accessToken !== undefined) {
        accessToken.value = update.accessToken ?? undefined;
      }
      if (update.refreshToken !== undefined) {
        refreshToken.value = update.refreshToken ?? undefined;
      }
      if (update.expiresAtMs !== undefined) {
        expiresAtMs.value = update.expiresAtMs;
      }
    },
  };
}

/** The slice of `Storage` the adapter uses. */
export type TokenStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface WebStorageTokenKeys {
  accessToken: string
  refreshToken: string
  /** Holds the access token's expiry as epoch milliseconds. */
  accessTokenExpiry: string
}

export interface WebStorageTokensOptions {
  storage: TokenStorage
  keys: WebStorageTokenKeys
}

function isLocalStorage(storage: TokenStorage): boolean {
  try {
    return storage === (globalThis as { localStorage?: unknown }).localStorage;
  }
  catch {
    // Reading `localStorage` throws where storage access is blocked.
    return false;
  }
}

/**
 * The tokens live in web storage. `sharedAcrossTabs` is true for `localStorage`, whose writes
 * every tab of the origin sees; `sessionStorage` belongs to one tab. `sync()` re-reads storage,
 * so a sibling tab's write is visible when it returns.
 */
export function createWebStorageTokens({ storage, keys }: WebStorageTokensOptions): BearerTokens {
  const version = ref(0);

  function get(key: string): string | undefined {
    void version.value;
    try {
      return storage.getItem(key) ?? undefined;
    }
    catch {
      return undefined;
    }
  }

  function put(key: string, value: string | null): void {
    try {
      if (value === null || value === "") {
        storage.removeItem(key);
      }
      else {
        storage.setItem(key, value);
      }
    }
    catch {
      // A full or blocked store behaves as one that holds nothing.
    }
  }

  const view = computed(() => viewOf(get(keys.accessToken), parseEpochMsCookie(get(keys.accessTokenExpiry))));
  const hasRefreshToken = computed(() => viewOf(get(keys.refreshToken), null).present);
  const sharedExpiryMs = computed(() => parseEpochMsCookie(get(keys.accessTokenExpiry)));
  // The first view is taken now: storage is not reactive, so the view moves on only at `sync()`.
  void [view.value, hasRefreshToken.value, sharedExpiryMs.value];

  return {
    sharedAcrossTabs: isLocalStorage(storage),
    expiryWrittenByApp: true,
    hasAccessToken: computed(() => view.value.present),
    hasRefreshToken,
    sharedExpiryMs,
    sync() {
      version.value++;
    },
    readAccessToken: () => view.value,
    clear() {
      put(keys.accessToken, null);
      put(keys.refreshToken, null);
      put(keys.accessTokenExpiry, null);
      version.value++;
    },
    getAccessToken: () => get(keys.accessToken),
    getRefreshToken: () => get(keys.refreshToken),
    setTokens(update) {
      if (update.accessToken !== undefined) {
        put(keys.accessToken, update.accessToken);
      }
      if (update.refreshToken !== undefined) {
        put(keys.refreshToken, update.refreshToken);
      }
      if (update.expiresAtMs !== undefined) {
        put(keys.accessTokenExpiry, update.expiresAtMs === null ? null : String(update.expiresAtMs));
      }
      version.value++;
    },
  };
}
