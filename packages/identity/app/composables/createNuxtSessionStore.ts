import { useState } from "#app";

import type { IdentityCookieNames } from "../config";
import { createIdentitySessionStore } from "../session/identitySessionStore";
import { identityKeys } from "../session/instanceKeys";
import { createInitialSessionState, createSessionState } from "../session/sessionState";
import type { IdentitySessionStore } from "../session/storeContract";
import { createCookieMarkerTokens } from "../session/tokenAdapters";
import type { SessionState } from "../session/types";
import type { IdentityUser } from "../types/user";

import { createNuxtCookieJar } from "./createNuxtCookieJar";
import { warnOnSharedCookieNames } from "./warnOnSharedCookieNames";

export interface CreateNuxtSessionStoreOptions {
  /** The marker cookies to read. The store never reaches for app config itself. */
  cookieNames: IdentityCookieNames
  /**
   * The instance this store belongs to; default `"identity"`. The `useState` key (the SSR
   * payload key) is `identity-session` for the default and `identity-session:<name>` otherwise,
   * and the store reads its cookies through a jar of the same name.
   */
  name?: string
}

/**
 * The single owner of client identity state on Nuxt: the state-machine fields live in one keyed
 * `useState` (so they travel in the SSR payload) and presence is read from the marker cookies
 * through the Nuxt cookie jar. Every other identity composable is a thin view over this store,
 * so there is exactly one writer of session state.
 *
 * In dev it warns when another instance on the same Nuxt app already reads one of these cookie
 * names (see `warnOnSharedCookieNames`).
 */
export function createNuxtSessionStore<TUser = IdentityUser>({
  cookieNames,
  name,
}: CreateNuxtSessionStoreOptions): IdentitySessionStore<TUser> {
  const keys = identityKeys(name);
  warnOnSharedCookieNames(name, cookieNames);
  return createIdentitySessionStore<TUser>({
    state: createSessionState<TUser>(useState<SessionState<TUser>>(keys.stateKey, createInitialSessionState)),
    tokens: createCookieMarkerTokens({ names: cookieNames, jar: createNuxtCookieJar({ name }) }),
  });
}
