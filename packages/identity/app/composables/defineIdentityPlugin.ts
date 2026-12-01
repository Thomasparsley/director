import { defineNuxtPlugin } from "#app";
import type { NuxtApp, ObjectPlugin } from "#app";

import { resolveIdentityOptions } from "../config";
import type { IdentityOptions } from "../config";
import { bootstrapIdentityOnClient, bootstrapIdentityOnServer } from "../session/bootstrapPolicy";
import type { IdentityInstance } from "../session/identityInstance";
import { defaultIdentityName, identityKeys } from "../session/instanceKeys";
import type { IdentityUser } from "../types/user";

import { createIdentity } from "./createIdentity";
import { createNuxtSessionStore } from "./createNuxtSessionStore";

/** How the app's plugin is registered with Nuxt, and when and whether it boots the session. */
export interface IdentityPluginOptions {
  /**
   * The Nuxt plugin's name (what `dependsOn` refers to). Default `"identityInstance"` for the
   * default instance, and `"identityInstance:<instanceName>"` for a named one, so two identity
   * plugin files never share a Nuxt plugin name.
   */
  name?: string
  /** Default `"pre"`: identity is built before the app's own plugins. */
  enforce?: "pre" | "post"
  /**
   * Plugins this one waits for, by their `name`. This is how identity goes after the app's GraphQL
   * client, or after the plugin that resolves a tenant.
   */
  dependsOn?: string[]
  /** Default `true`: Nuxt runs the plugin without making later plugins wait for it. */
  parallel?: boolean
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
 * The app's identity plugin, built from its options. The layer registers no plugin of its own:
 * extending it does nothing until the app writes this file.
 *
 * ```ts
 * // app/plugins/identity.ts
 * export default defineIdentityPlugin({ api });
 * ```
 *
 * `options` is the app's {@link IdentityOptions}, or a function that builds them once the Nuxt
 * app exists (to read runtime config, or a client an earlier plugin provided; list that plugin
 * in `dependsOn`). The plugin
 *
 * 1. resolves the options under the instance's name (`instanceName`, else `options.name`, else
 *    `"identity"`),
 * 2. builds the instance with `createIdentity`,
 * 3. bootstraps its session (server: `bootstrapIdentityOnServer`, client:
 *    `bootstrapIdentityOnClient`) unless `skipBootstrap` says not to,
 * 4. provides it, as `$identityInstance` for the default name and `$identityInstance:<name>` for
 *    another.
 *
 * Everything that is per instance is threaded from that one name: the store and its cookie jar,
 * the SSR bootstrap's store, and the provide key. One plugin file per instance; the instances
 * share nothing as long as their names, cookie names and plugin names differ.
 */
export function defineIdentityPlugin<TUser = IdentityUser>(
  options: IdentityOptions<TUser> | ((nuxtApp: NuxtApp) => IdentityOptions<TUser>),
  {
    name: pluginName,
    enforce = "pre",
    dependsOn,
    parallel = true,
    instanceName,
    skipBootstrap,
  }: IdentityPluginOptions = {},
) {
  return defineNuxtPlugin({
    name: pluginName ?? (instanceName === undefined || instanceName === defaultIdentityName
      ? "identityInstance"
      : `identityInstance:${instanceName}`),
    enforce,
    // Nuxt types plugin names as a generated union that follows the app's own plugins; this layer
    // cannot know them, so the names stay plain strings here and Nuxt checks them at runtime.
    ...(dependsOn === undefined ? {} : { dependsOn: dependsOn as Exclude<ObjectPlugin["dependsOn"], undefined> }),
    parallel,
    setup: async (nuxtApp) => {
      const input = typeof options === "function" ? options(nuxtApp as NuxtApp) : options;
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
          bootstrapIdentityOnClient(instance, nuxtApp as NuxtApp);
        }
      }

      return { provide: { [provideKey]: instance } };
    },
  });
}
