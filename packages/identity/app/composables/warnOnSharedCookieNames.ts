import { useNuxtApp } from "#app";

import type { IdentityCookieNames } from "../config";
import { identityKeys } from "../session/instanceKeys";

/** Which instance claimed each marker cookie name on this Nuxt app, and which clashes were reported. */
interface CookieClaims {
  owners: Record<string, string>
  reported: Set<string>
}

// A WeakMap keyed by the Nuxt app, not a property on it: an app with one instance keeps exactly the
// keys it has always had (see `session/instanceKeys.ts`), and the claims die with the app.
const claimsByApp = new WeakMap<object, CookieClaims>();

/**
 * Dev only: tells the app when two instances read the same marker cookies.
 *
 * Instances share nothing but what the app makes them share, and the cookie names are one of
 * those things: the jar's refs are per instance, but they read the one cookie in the browser.
 * Two instances left on the default names therefore see one login between them, and logging out
 * of one expires the cookies the other is still reading. That is only sometimes wanted (two
 * handles on one refresh cookie, which then also share a `crossTab.lockName`), so it warns and
 * never throws.
 *
 * Tracked per Nuxt app, so a request never sees another request's claims.
 * The first instance to claim a name owns it; a later instance with a different name that
 * claims the same cookie is reported once. The same instance registering again (the plugin's
 * SSR bootstrap builds its store a second time) is not a clash.
 */
export function warnOnSharedCookieNames(name: string | undefined, cookieNames: IdentityCookieNames): void {
  if (!import.meta.dev) {
    return;
  }
  const instance = identityKeys(name).name;
  const app = useNuxtApp() as object;
  let claims = claimsByApp.get(app);
  if (!claims) {
    claims = { owners: {}, reported: new Set<string>() };
    claimsByApp.set(app, claims);
  }

  for (const cookie of new Set(Object.values(cookieNames))) {
    const owner = claims.owners[cookie] ??= instance;
    const reportKey = `${instance}\u0000${cookie}`;
    if (owner === instance || claims.reported.has(reportKey)) {
      continue;
    }
    claims.reported.add(reportKey);
    console.warn(
      `[identity] The instance "${instance}" reads the cookie "${cookie}", which the instance `
      + `"${owner}" already reads. Instances on the same cookie names share one login: logging out `
      + "of one expires the cookies the other is still using. Give each instance its own `cookies` "
      + "(and `crossTab.lockName`, if they must share a refresh cookie on purpose).",
    );
  }
}
