// A regression guard for plugin ordering. It has a default order and no `dependsOn`, and its
// filename sorts BEFORE `identity.ts`, so identity can only have started first if its literal
// `enforce: "pre"` reached Nuxt, which is the guarantee an app gets by default.
//
// It checks that identity STARTED, not that it finished: identity is `parallel`, so Nuxt does not
// wait for its (server-side) bootstrap before running later plugins, and the instance itself is
// provided only after that. An app that needs the instance in its own plugin's setup says so with
// `dependsOn: ["identityInstance"]`. What `createIdentity` does synchronously is create the
// session state, so its presence means identity's setup began before this one.
// If the metadata were lost this throws and every page fails to render, in the e2e run.
export default defineNuxtPlugin({
  name: "usesIdentity",
  setup() {
    if (useState("identity-session").value === undefined) {
      throw new Error("[playground] The identity plugin has not started: its `enforce: \"pre\"` was lost.");
    }
  },
});
