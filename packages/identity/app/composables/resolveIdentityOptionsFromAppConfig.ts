import { toRaw } from "vue";

import { useAppConfig } from "#app";

import { resolveIdentityOptions } from "../config";
import type { IdentityOptions, ResolvedIdentityOptions } from "../config";
import { IdentityNotConfiguredError } from "../errors/identityError";

/**
 * An opt-in convenience: reads `identity` from `app.config` and resolves it into
 * {@link ResolvedIdentityOptions}. Nothing else in the layer reads app config; an app that
 * would rather build its options in code calls `resolveIdentityOptions` itself.
 *
 * The same trade as `@directorkit/gql` (ADR-0021). Type the entry with `satisfies` — a layer
 * cannot reliably augment `nuxt/schema` for a program that compiles its raw source (the
 * ADR-0001 trade):
 *
 * ```ts
 * // app/app.config.ts
 * export default defineAppConfig({
 *   identity: {
 *     api: { ...makeIdentityApiClient(baseUrl), fetchUser: () => myFetchUser() },
 *   } satisfies IdentityOptions,
 * });
 * ```
 *
 * Throws {@link IdentityNotConfiguredError} when `identity.api` is not set. The values come
 * back as the objects the app wrote, not as the reactive proxies Nuxt wraps app config in.
 *
 * `name` is the instance the options are for. It is stamped onto the result (over any
 * `identity.name`), so the store, the cookie jar and the provide key built from it line up with
 * the instance a plugin registers. There is one `identity` entry in app config: a second instance
 * that reads it shares its `api` and cookie names, which is the collision the dev warning in
 * `createNuxtSessionStore` reports. Give a named instance its own options instead
 * (`defineIdentityPlugin(options, { instanceName })`).
 */
export function resolveIdentityOptionsFromAppConfig(name?: string): ResolvedIdentityOptions {
  const input = (useAppConfig() as { identity?: Partial<IdentityOptions> }).identity;
  if (!input?.api) {
    throw new IdentityNotConfiguredError(
      "identity.api",
      "[identity] No API configured. Set `identity.api` in app.config so the identity layer "
      + "knows how to talk to your backend (see IdentityOptions).",
    );
  }

  return resolveIdentityOptions({
    ...input,
    ...(name === undefined ? {} : { name }),
    api: toRaw(input.api),
    challengeApi: input.challengeApi && toRaw(input.challengeApi),
    passkeyApi: input.passkeyApi && toRaw(input.passkeyApi),
    passkeyCeremony: input.passkeyCeremony && toRaw(input.passkeyCeremony),
    permissions: input.permissions && toRaw(input.permissions),
  });
}
