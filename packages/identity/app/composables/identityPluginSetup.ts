import type { NuxtApp } from "#app";

import { resolveIdentityOptions } from "../config";
import type { IdentityOptions } from "../config";
import { bootstrapIdentityOnClient, bootstrapIdentityOnServer } from "../session/bootstrapPolicy";
import type { IdentityInstance } from "../session/identityInstance";
import { identityKeys } from "../session/instanceKeys";
import type { IdentityUser } from "../types/user";

import { createIdentity } from "./createIdentity";
import { createNuxtSessionStore } from "./createNuxtSessionStore";

/** What the setup does beyond the options: which instance it is, and whether it boots the session. */
export interface IdentityPluginSetupOptions {
  /**
   * The instance's name: `IdentityOptions.name`, and it wins over it. Default `"identity"`. The
   * instance is provided as `$identityInstance` (default name) or `$identityInstance:<name>`, and
   * `useIdentity(name)` reads it back.
   */
  instanceName?: string
  /**
   * Checked once, when the plugin runs, on both sides of the render. When it returns `true` the
   * instance is still built and provided but its session is not bootstrapped; the session stays
   * `unknown` until something calls `identity.session.bootstrap()` (or `whenSettled()`, which
   * starts it). For a request that is parked for maintenance, or a boot that waits for the
   * tenant.
   */
  skipBootstrap?: () => boolean
}

/**
 * The `setup` of the app's identity plugin. The layer registers no plugin of its own: extending
 * it does nothing until the app writes this file.
 *
 * ```ts
 * // app/plugins/identity.ts
 * export default defineNuxtPlugin({
 *   name: "identityInstance",
 *   enforce: "pre",
 *   parallel: true,
 *   setup: identityPluginSetup({ api }),
 * });
 * ```
 *
 * The app writes `defineNuxtPlugin({ ... })` itself, with its metadata as literals, because Nuxt
 * reads `name`, `enforce`, `dependsOn` and `parallel` out of the source at build time, only from a
 * literal `defineNuxtPlugin(...)` call. A helper that wrapped the call would lose them (order 0
 * instead of `pre`, no dependency graph). For a named instance use
 * `name: "identityInstance:<instanceName>"` so two identity plugins never share a plugin name.
 *
 * `options` is the app's {@link IdentityOptions}, or a function that builds them once the Nuxt app
 * exists (to read runtime config, or a client an earlier plugin provided; list that plugin in
 * `dependsOn`). The setup
 *
 * 1. resolves the options under the instance's name (`instanceName`, else `options.name`, else
 *    `"identity"`),
 * 2. builds the instance with `createIdentity`,
 * 3. bootstraps its session (server: `bootstrapIdentityOnServer`, client:
 *    `bootstrapIdentityOnClient`) unless `skipBootstrap` says not to,
 * 4. provides it, as `$identityInstance` for the default name and `$identityInstance:<name>` for
 *    another.
 *
 * Everything per instance is threaded from that one name: the store and its cookie jar, the SSR
 * bootstrap's store, and the provide key.
 */
export function identityPluginSetup<TUser = IdentityUser>(
  options: IdentityOptions<TUser> | ((nuxtApp: NuxtApp) => IdentityOptions<TUser>),
  { instanceName, skipBootstrap }: IdentityPluginSetupOptions = {},
) {
  return async (nuxtApp: NuxtApp) => {
    const input = typeof options === "function" ? options(nuxtApp) : options;
    const resolved = resolveIdentityOptions<TUser>({ ...input, name: instanceName ?? input.name });
    // The Nuxt app property is `$<provide key>`; `provide` wants the key without the `$`.
    const provideKey = identityKeys(resolved.name).instanceKey.slice(1);

    const instance: IdentityInstance<TUser> = createIdentity(resolved);

    if (!skipBootstrap?.()) {
      if (import.meta.server) {
        await bootstrapIdentityOnServer(
          instance,
          createNuxtSessionStore({ cookieNames: resolved.cookies, name: resolved.name }),
        );
      }
      else {
        bootstrapIdentityOnClient(instance, nuxtApp);
      }
    }

    return { provide: { [provideKey]: instance } };
  };
}
