/**
 * Every per-app key an identity instance owns, derived from the instance's name.
 *
 * Tier 0: pure strings, no Nuxt. Two instances in one app (a user and an impersonation session, a
 * second backend, two in one test file) share nothing as long as their names differ, because
 * nothing below is a fixed key.
 *
 * The default instance, named `"identity"`, keeps the keys the layer has always used, byte for
 * byte, so an app with one instance sees no change in its cookie refs, SSR payload, Nuxt app
 * properties or lock. Any other name derives its keys from the name.
 *
 * | Key | Default (`"identity"`) | Named (`<name>`) |
 * | --- | --- | --- |
 * | session memo | `$__identitySession` | `$__identity:<name>:session` |
 * | cookie ref memo | `$__identityCookieRefs`, one object keyed by cookie name | `$__identity:<name>:cookie:<cookieName>` |
 * | `useState` (SSR payload) | `identity-session` | `identity-session:<name>` |
 * | Nuxt app property | `$identityInstance` | `$identityInstance:<name>` |
 * | Vue injection | `identity:instance` | `identity:instance:<name>` |
 * | lock | `identityLockName()` | `identityLockName(<name>)` |
 */
export const defaultIdentityName = "identity";

export interface CookieRefSlot {
  /**
   * `undefined`: the slot is a direct property of the Nuxt app. Otherwise: a property of the
   * object memoised on the Nuxt app under this key.
   */
  container: string | undefined
  key: string
}

export interface IdentityKeys {
  name: string
  /** The Nuxt app property the session service is memoised under. */
  sessionMemo: string
  /** The `useState` key of the session state machine, which is also its SSR payload key. */
  stateKey: string
  /** Where the ref of one marker cookie is memoised. */
  cookieRefSlot: (cookieName: string) => CookieRefSlot
  /** The Nuxt app property the instance is provided as (`$` included, as Nuxt writes it). */
  instanceKey: string
  /** The `provide`/`inject` key of the instance. */
  injectionKey: string
}

export function assertIdentityName(name: string): string {
  if (typeof name !== "string" || name.trim() === "") {
    throw new TypeError("[identity] An instance name must be a non-empty string.");
  }
  return name;
}

export function identityKeys(name: string = defaultIdentityName): IdentityKeys {
  assertIdentityName(name);
  if (name === defaultIdentityName) {
    return {
      name,
      sessionMemo: "$__identitySession",
      stateKey: "identity-session",
      cookieRefSlot: cookieName => ({ container: "$__identityCookieRefs", key: cookieName }),
      instanceKey: "$identityInstance",
      injectionKey: "identity:instance",
    };
  }
  return {
    name,
    sessionMemo: `$__identity:${name}:session`,
    stateKey: `identity-session:${name}`,
    cookieRefSlot: cookieName => ({ container: undefined, key: `$__identity:${name}:cookie:${cookieName}` }),
    instanceKey: `$identityInstance:${name}`,
    injectionKey: `identity:instance:${name}`,
  };
}
