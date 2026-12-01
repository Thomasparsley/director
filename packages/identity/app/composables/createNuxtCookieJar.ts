import type { Ref } from "vue";

import { refreshCookie, useCookie, useNuxtApp } from "#app";

import { readJarCookie } from "../core/cookieValue";
import { identityKeys } from "../session/instanceKeys";
import type { CookieJarPort } from "../session/storeContract";

// Stashed on the (per-request) Nuxt app so every jar shares ONE ref per cookie. Two independent
// `useCookie(...)` refs do not sync, so a clear through one left another reporting the old
// value (bug B4 upstream). Memoising per Nuxt app keeps the ref shared within a request and
// isolated across SSR requests. The memo is per instance name too: two instances never share a
// ref, so one clearing its cookie cannot blank the other's (see `session/instanceKeys.ts`).

export interface CreateNuxtCookieJarOptions {
  /** The instance this jar belongs to. Default `"identity"`. */
  name?: string
}

/**
 * The cookie jar over Nuxt's `useCookie`.
 *
 * The refs are read-only: the identity cookies belong to the server, and a writable ref writes
 * `document.cookie` whenever it is assigned, which would put a host-only cookie next to the
 * server's `Domain=` one (the browser then sends both). The jar assigns them only to mirror
 * what it read from the browser. The default is `undefined`, not "false": a string default
 * would be serialised into the Nuxt payload and override the real cookie on hydration.
 *
 * `useCookie` needs a Nuxt context, so a ref is created on the first `read` of a name; read each
 * name once while the context is active (`createCookieMarkerTokens` does).
 */
export function createNuxtCookieJar({ name: instanceName }: CreateNuxtCookieJarOptions = {}): CookieJarPort {
  const keys = identityKeys(instanceName);
  const nuxtApp = useNuxtApp() as unknown as Record<string, unknown>;

  function cookieRef(name: string): Ref<unknown> {
    const slot = keys.cookieRefSlot(name);
    const refs = slot.container
      ? (nuxtApp[slot.container] ??= {}) as Record<string, Ref<unknown>>
      : nuxtApp as Record<string, Ref<unknown>>;
    refs[slot.key] ??= useCookie<unknown>(name, {
      default: () => undefined,
      readonly: true,
    }) as unknown as Ref<unknown>;
    return refs[slot.key]!;
  }

  return {
    read(name) {
      // `useCookie` decodes "true" and digits with destr, so the ref can hold a boolean or a
      // number; the parsers accept the text form of both.
      const value = cookieRef(name).value;
      return value === undefined || value === null ? undefined : String(value);
    },

    expire(name) {
      if (typeof document !== "undefined") {
        // The refs are read-only and never write the jar. This cannot remove the server's
        // `Domain=` cookie; callers reach here after the server has already deleted it.
        document.cookie = `${name}=; Path=/; Max-Age=0`;
      }
      cookieRef(name).value = undefined;
    },

    /**
     * Copies one cookie from `document.cookie` into its ref, synchronously. Nuxt's
     * `refreshCookie` only posts a message that the refs pick up later, and on browsers with no
     * cookie-store events (Safari, Firefox) a sibling tab's write would stay invisible until
     * then. Server: there is no jar to read.
     */
    notify(name) {
      if (typeof document !== "undefined") {
        cookieRef(name).value = readJarCookie(document.cookie, name);
      }
      refreshCookie(name);
    },
  };
}
