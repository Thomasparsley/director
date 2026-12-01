import { useState } from "#app";

import type { IdentityCookieNames } from "../config";
import { createIdentitySessionStore } from "../session/identitySessionStore";
import { createInitialSessionState, createSessionState } from "../session/sessionState";
import type { IdentitySessionStore } from "../session/storeContract";
import { createCookieMarkerTokens } from "../session/tokenAdapters";
import type { SessionState } from "../session/types";
import type { IdentityUser } from "../types/user";

import { createNuxtCookieJar } from "./createNuxtCookieJar";

const SESSION_STATE_KEY = "identity-session";

export interface CreateNuxtSessionStoreOptions {
  /** The marker cookies to read. The store never reaches for app config itself. */
  cookieNames: IdentityCookieNames
}

/**
 * The single owner of client identity state on Nuxt: the state-machine fields live in one keyed
 * `useState` (so they travel in the SSR payload) and presence is read from the marker cookies
 * through the Nuxt cookie jar. Every other identity composable is a thin view over this store,
 * so there is exactly one writer of session state.
 */
export function createNuxtSessionStore<TUser = IdentityUser>({
  cookieNames,
}: CreateNuxtSessionStoreOptions): IdentitySessionStore<TUser> {
  return createIdentitySessionStore<TUser>({
    state: createSessionState<TUser>(useState<SessionState<TUser>>(SESSION_STATE_KEY, createInitialSessionState)),
    tokens: createCookieMarkerTokens({ names: cookieNames, jar: createNuxtCookieJar() }),
  });
}
