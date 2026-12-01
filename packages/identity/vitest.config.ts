import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    {
      // Nuxt defines `import.meta.dev`; under bare Vitest (where `define` does not reach
      // `import.meta.*`) it is undefined, which would leave the dev-only guards, such as the
      // duplicate-instance warning, untestable.
      name: "identity:import-meta-dev",
      transform: code => (code.includes("import.meta.dev") ? code.replaceAll("import.meta.dev", "true") : null),
    },
    {
      // Likewise `import.meta.server`, undefined under bare Vitest (so every spec runs as the
      // client). A spec that wants the server render sets `globalThis.__identityTestServer`
      // (test/renderSide.ts); nothing else changes, and `import.meta.client` stays undefined.
      name: "identity:import-meta-server",
      transform: code => (
        code.includes("import.meta.server")
          ? code.replaceAll("import.meta.server", "(globalThis.__identityTestServer === true)")
          : null
      ),
    },
  ],

  resolve: {
    alias: {
      "#layers/director-common": fileURLToPath(new URL("../common", import.meta.url)),
      "#layers/director-identity": fileURLToPath(new URL(".", import.meta.url)),

      // `#app` only exists inside a Nuxt build. The session store and the runtime-config
      // resolver reach through it (useState/useCookie/useNuxtApp/useAppConfig), so specs
      // get a stub that re-supplies only what the code touches — the same trade as
      // dialogs' `#app` stub.
      "#app": fileURLToPath(new URL("./test/nuxtApp.ts", import.meta.url)),
    },
  },

  test: {
    environment: "happy-dom",
    // `transports/` too, since the passkey ceremony lives out there — see
    // transports/passkey.ts for why it cannot live under app/.
    include: ["app/**/*.spec.ts", "transports/**/*.spec.ts"],
  },
});
