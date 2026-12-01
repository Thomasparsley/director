import { identityOptions } from "../utils/identityOptions";

// The app owns its identity plugin: extending @directorkit/identity registers nothing, so this
// file is what boots the session. `identityPluginSetup` (auto-imported from the layer) is the
// `setup`: it builds the instance, bootstraps its session (on the server before render, on the
// client after hydration) and provides it, so `useIdentity()` finds it.
//
// The metadata is written out here, as literals, on purpose. Nuxt reads `name`, `enforce`,
// `dependsOn` and `parallel` from the source at build time, and only from a literal
// `defineNuxtPlugin({ ... })` call; a helper wrapping the call would lose them.
// `aaaUsesIdentity.ts` guards that (and `architecture.spec.ts` holds the literal).
export default defineNuxtPlugin({
  name: "identityInstance",
  enforce: "pre",
  parallel: true,
  setup: identityPluginSetup(identityOptions),
});
