import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// The tier invariant, held as code: tier 0 imports no Nuxt, nothing under `session/` reads app
// config, and the one reader of app config is the opt-in resolver.
const appDir = dirname(fileURLToPath(import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      return entry === "__testing__" ? [] : sourceFiles(path);
    }
    return path.endsWith(".ts") && !path.endsWith(".spec.ts") ? [path] : [];
  });
}

function importsOf(file: string): string[] {
  const source = readFileSync(file, "utf8");
  return [...source.matchAll(/^(?:import|export)\b[^;]*?\bfrom\s+"([^"]+)"/gms)].map(match => match[1]!);
}

/** Every file reachable from `entry` through relative imports, `entry` included. */
function relativeClosure(entry: string): string[] {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) {
      continue;
    }
    seen.add(file);
    for (const specifier of importsOf(file)) {
      if (specifier.startsWith(".")) {
        queue.push(`${resolve(dirname(file), specifier)}.ts`);
      }
    }
  }
  return [...seen];
}

describe("identity options (tier 0)", () => {
  it("app/config.ts imports nothing from Nuxt, directly or through what it imports", () => {
    const nuxtImports = relativeClosure(join(appDir, "config.ts")).flatMap(file =>
      importsOf(file)
        .filter(specifier => specifier === "#app" || specifier === "#imports" || specifier.startsWith("nuxt"))
        .map(specifier => `${relative(appDir, file)} imports ${specifier}`),
    );

    expect(nuxtImports).toEqual([]);
  });
});

describe("runStepUp (tier 0)", () => {
  it("core/stepUp.ts imports nothing at all, so no Nuxt and no dialog can come with it", () => {
    expect(importsOf(join(appDir, "core/stepUp.ts"))).toEqual([]);
  });
});

describe("where app config is read", () => {
  const files = sourceFiles(appDir);

  it("nothing outside resolveIdentityOptionsFromAppConfig.ts mentions useAppConfig or useIdentityRuntime", () => {
    const offenders = files
      .filter(file => !file.endsWith("resolveIdentityOptionsFromAppConfig.ts"))
      .filter(file => /useAppConfig|useIdentityRuntime/.test(readFileSync(file, "utf8")))
      .map(file => relative(appDir, file));

    expect(offenders).toEqual([]);
  });

  it("no module under session/ reaches up into composables/ or reads app config", () => {
    const offenders = files
      .filter(file => relative(appDir, file).startsWith("session/"))
      .filter(file =>
        importsOf(file).some(specifier => /(^|\/)(composables|plugins)\//.test(specifier))
        || /useAppConfig|useIdentityRuntime/.test(readFileSync(file, "utf8")),
      )
      .map(file => relative(appDir, file));

    expect(offenders).toEqual([]);
  });

  it("the runtime object, its memo key and its factory context are gone", () => {
    const survivors = files.filter(file =>
      /IdentityRuntime|IdentityApiFactoryContext|__identityRuntime|IdentityAppConfig/.test(readFileSync(file, "utf8")),
    ).map(file => relative(appDir, file));

    expect(survivors).toEqual([]);
  });
});

describe("the store contract (tier 0)", () => {
  const tierZero = [
    "session/storeContract.ts",
    "session/sessionState.ts",
    "session/tokenAdapters.ts",
    "session/identitySessionStore.ts",
    "session/sessionService.ts",
    "session/crossTabExchange.ts",
    "session/identityInstance.ts",
    "session/keepAliveHost.ts",
    "session/reloginCoordinator.ts",
    "session/bootstrapPolicy.ts",
  ];

  it.each(tierZero)("%s imports no Nuxt, directly or through what it imports", (entry) => {
    const nuxtImports = relativeClosure(join(appDir, entry)).flatMap(file =>
      importsOf(file)
        .filter(specifier => specifier === "#app" || specifier === "#imports" || specifier.startsWith("nuxt"))
        .map(specifier => `${relative(appDir, file)} imports ${specifier}`),
    );

    expect(nuxtImports).toEqual([]);
  });

  it("the Nuxt cookie jar and the Nuxt store are tier 1: they sit outside session/", () => {
    expect(sourceFiles(appDir).map(file => relative(appDir, file))).toEqual(
      expect.arrayContaining(["composables/createNuxtCookieJar.ts", "composables/createNuxtSessionStore.ts"]),
    );
  });

  it("sessionService, the token lifecycle wiring and the cross-tab exchange import the contract", () => {
    for (const [file, pattern] of [
      ["session/sessionService.ts", /import type \{ IdentitySessionStore \} from "\.\/storeContract"/],
      ["composables/useIdentityTokenLifecycle.ts", /import type \{ IdentitySessionStore \} from "\.\.\/session\/storeContract"/],
      ["composables/useIdentityAuthentication.ts", /import type \{ IdentitySessionStore \} from "\.\.\/session\/storeContract"/],
      ["session/crossTabExchange.ts", /import type \{ AccessTokenView \} from "\.\/storeContract"/],
    ] as const) {
      expect(readFileSync(join(appDir, file), "utf8"), file).toMatch(pattern);
    }
  });

  it("useSessionStore, reloadCookie and reloadExpiryCookie are gone from the store's surface", () => {
    const files = sourceFiles(appDir);
    const survivors = files
      .filter(file => /useSessionStore|reloadExpiryCookie|\.reloadCookie\b|\baccessCookie\b/.test(readFileSync(file, "utf8")))
      .map(file => relative(appDir, file));

    expect(survivors).toEqual([]);
    expect(files.map(file => relative(appDir, file))).not.toContain("session/store.ts");
  });
});

describe("the assembly seams (K3)", () => {
  const files = sourceFiles(appDir);

  it("_keepAlive, its four setters and the old instance factory are gone from the tree", () => {
    const survivors = files
      .filter(file => /_keepAlive|setIdleSource|setIdleRefreshDueHandler|setExpiredHandler|setPromptReloginHandler|useIdentityInstance/.test(readFileSync(file, "utf8")))
      .map(file => relative(appDir, file));

    expect(survivors).toEqual([]);
  });

  it("the layer's own wiring, tier 1 and tier 2, sits outside session/ and above it", () => {
    expect(files.map(file => relative(appDir, file))).toEqual(
      expect.arrayContaining([
        "composables/createIdentity.ts",
        "composables/bindWakeSignals.ts",
        "composables/bindLifecycleToAuthorization.ts",
        "composables/useIdentityRelogin.ts",
      ]),
    );
  });
});

describe("the app owns its plugin (K5)", () => {
  const files = sourceFiles(appDir);
  const packageRoot = resolve(appDir, "..");
  const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { files: string[] };

  it("the layer has no app/plugins directory, so nothing registers itself", () => {
    expect(existsSync(join(appDir, "plugins"))).toBe(false);
    expect(files.map(file => relative(appDir, file)).filter(file => file.startsWith("plugins/"))).toEqual([]);
  });

  it("package.json `files` ships nothing from app/plugins/", () => {
    const shipped = manifest.files.filter(entry => !entry.startsWith("!"));

    // `app` is shipped as a whole directory, so the guarantee is that the directory is gone.
    expect(shipped).toContain("app");
    expect(shipped.filter(entry => /plugins/.test(entry))).toEqual([]);
    expect(existsSync(join(packageRoot, "app/plugins"))).toBe(false);
  });

  it("nuxt.config.ts registers no plugin and no addPlugin call exists in the layer", () => {
    expect(readFileSync(join(packageRoot, "nuxt.config.ts"), "utf8")).not.toMatch(/\bplugins\b|addPlugin/);
    expect(files.filter(file => /addPlugin/.test(readFileSync(file, "utf8")))).toEqual([]);
  });

  it("the layer calls defineNuxtPlugin nowhere: the app writes the call, so Nuxt can read its metadata", () => {
    const callers = files
      .filter(file => /import[^;]*defineNuxtPlugin/.test(readFileSync(file, "utf8")))
      .map(file => relative(appDir, file));

    expect(callers).toEqual([]);
    expect(files.filter(file => /defineIdentityPlugin/.test(readFileSync(file, "utf8")))).toEqual([]);
  });

  // Nuxt reads a plugin's `name`, `enforce`, `dependsOn` and `parallel` at build time, only from a
  // literal `defineNuxtPlugin(...)` call (nuxt `extractMetadata`). The plugin specs call `setup`
  // directly and cannot see that, so the playground's file is held to the literal form here.
  it("the playground's identity plugin is a literal defineNuxtPlugin call with enforce: \"pre\"", () => {
    const source = readFileSync(join(packageRoot, "../../playground/app/plugins/identity.ts"), "utf8")
      .replace(/^\s*\/\/.*$/gm, "");

    expect(source).toMatch(/export default defineNuxtPlugin\(\{/);
    expect(source).toMatch(/name: "identityInstance"/);
    expect(source).toMatch(/enforce: "pre"/);
    expect(source).toMatch(/parallel: true/);
    expect(source).toMatch(/setup: identityPluginSetup\(/);
  });

  it("the bootstrap policy imports only from session/ and only relatively", () => {
    const specifiers = importsOf(join(appDir, "session/bootstrapPolicy.ts"));

    expect(specifiers.every(specifier => specifier.startsWith("./") || specifier === "vue")).toBe(true);
  });
});
