/**
 * The Nuxt-bound surface (tier 1 and 2): the assembly, the plugin setup, the cookie jar and store
 * that read `useCookie`/`useState`, the blocks that need the Nuxt app, and the composables. This
 * is the only barrel that imports Nuxt; `./index` leaves it out so a tier-0 consumer never loads it.
 *
 * `createIdentityInstance`, `bootstrapIdentityOnServer` and `bootstrapIdentityOnClient` are Nuxt-free
 * themselves; they sit here because an app that assembles an instance is on Nuxt.
 */

export { createIdentity } from "../composables/createIdentity";
export { createIdentityInstance } from "../session/identityInstance";
export { identityPluginSetup } from "../composables/identityPluginSetup";
export type { IdentityPluginSetupOptions } from "../composables/identityPluginSetup";
export { provideIdentity } from "../composables/provideIdentity";
export { useIdentity } from "../composables/useIdentity";

export { createNuxtSessionStore } from "../composables/createNuxtSessionStore";
export type { CreateNuxtSessionStoreOptions } from "../composables/createNuxtSessionStore";
export { createNuxtCookieJar } from "../composables/createNuxtCookieJar";
export type { CreateNuxtCookieJarOptions } from "../composables/createNuxtCookieJar";

export { bindWakeSignals } from "../composables/bindWakeSignals";
export type { WakeSignalTargets } from "../composables/bindWakeSignals";
export { bindLifecycleToAuthorization } from "../composables/bindLifecycleToAuthorization";

export { resolveIdentityOptionsFromAppConfig } from "../composables/resolveIdentityOptionsFromAppConfig";
export { bootstrapIdentityOnClient, bootstrapIdentityOnServer } from "../session/bootstrapPolicy";
export type { BootstrapHost } from "../session/bootstrapPolicy";

export { createIdentityPermissions } from "../composables/createIdentityPermissions";
export { createIdentityActivity } from "../composables/createIdentityActivity";
export type { CreateIdentityActivityOptions } from "../composables/createIdentityActivity";
export { createIdentityChallenge } from "../composables/createIdentityChallenge";
export type { CreateIdentityChallengeOptions } from "../composables/createIdentityChallenge";
export { createPasskeyClient } from "../composables/createPasskeyClient";
export type { CreatePasskeyClientOptions, PasskeyAssertion } from "../composables/createPasskeyClient";

export { useIdentityRelogin } from "../composables/useIdentityRelogin";
export { useIdentityKeepAlive } from "../composables/useIdentityKeepAlive";
export type { UseIdentityKeepAliveOptions } from "../composables/useIdentityKeepAlive";
