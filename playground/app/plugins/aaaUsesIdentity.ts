// A regression guard for plugin ordering. It has a default order, and its filename sorts BEFORE
// `identity.ts`, so it only sees the identity instance if the identity plugin's literal metadata
// reached Nuxt: `enforce: "pre"` puts identity ahead of it, and `dependsOn` makes it wait for the
// (parallel) identity plugin to finish providing. If the metadata were lost, `useIdentity()`
// would throw here and every page would fail to render, in the e2e run.
export default defineNuxtPlugin({
  name: "usesIdentity",
  dependsOn: ["identityInstance"],
  setup() {
    useIdentity();
  },
});
