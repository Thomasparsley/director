import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import * as challenge from "./challenge";
import * as config from "./config";
import * as errors from "./errors";
import * as index from "./index";
import * as nuxt from "./nuxt";
import * as permissions from "./permissions";
import * as session from "./session";
import * as transport from "./transport";

// The kit surface (K7, #20), held as code. The tables are #20's, written out: if an export is
// added to a barrel it has to be added here, and if it is not in #20's table it has to say why.
const kitDir = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(kitDir, "..");
const packageRoot = resolve(appDir, "..");
const repoRoot = resolve(packageRoot, "../..");

/** The runtime exports #20's table names, per barrel. Types are checked by `vue-tsc`. */
const table = {
  session: [
    "createIdentitySession",
    "createTokenLifecycle",
    "createKeepAliveController",
    "createAuthRecovery",
    "createCrossTabExchange",
    "browserLockManager",
    "identityLockName",
    "createReloginCoordinator",
    "createSessionState",
    "createIdentitySessionStore",
    "createCookieMarkerTokens",
    "createInMemoryTokens",
    "createWebStorageTokens",
    "planSsrSession",
    "readJarCookie",
    "parseAccessTokenCookie",
  ],
  permissions: ["permissionsSatisfy", "scopeChainSatisfies", "scopeChainHasAnyPermission"],
  transport: [
    "executeRequest",
    "parseJsonResponse",
    "isTimeoutError",
    "readRateLimitRejection",
    "makeIdentityApiClient",
    "makeIdentityChallengeApiClient",
    "makePasskeyApiClient",
    "HttpStatusCode",
  ],
  challenge: ["runStepUp"],
  errors: ["LoginErrorResults", "RefreshErrorResults", "ChallengeErrors", "PasskeyErrorResults"],
  nuxt: [
    "createIdentity",
    "createIdentityInstance",
    "identityPluginSetup",
    "provideIdentity",
    "createNuxtSessionStore",
    "createNuxtCookieJar",
    "bindWakeSignals",
    "bindLifecycleToAuthorization",
    "resolveIdentityOptionsFromAppConfig",
    "bootstrapIdentityOnServer",
    "bootstrapIdentityOnClient",
    "createIdentityPermissions",
    "createIdentityActivity",
    "createIdentityChallenge",
    "createPasskeyClient",
    "useIdentityRelogin",
    "useIdentityKeepAlive",
  ],
  config: ["resolveIdentityOptions"],
} satisfies Record<string, string[]>;

/** Runtime exports beyond #20's table. Each one is justified in the K7 report and the migration guide. */
const extras = {
  // Compared against by app code (`session.status === SessionStatuses.Expired`, a re-login
  // handler's `reason`); the `SessionStatus` and `SessionExpiredReason` types alone cannot be.
  session: ["SessionStatuses", "SessionExpiredReasons"],
  // What the layer throws, which an app catches (`error instanceof IdentityError`) or switches on
  // (`error.kind === IdentityErrorKinds.InstanceMissing`). Not in #20's table; added in K8 (#21).
  errors: [
    "IdentityError",
    "IdentityErrorKinds",
    "IdentityInstanceMissingError",
    "IdentityNotConfiguredError",
    "TokenRefreshFailedError",
  ],
  // The read side of `provideIdentity`/`identityPluginSetup`; a barrel that provides but cannot
  // read leaves app code reaching for the auto-import.
  nuxt: ["useIdentity"],
} satisfies Record<string, string[]>;

function expected(barrel: keyof typeof table): string[] {
  return [...table[barrel], ...(extras as Record<string, string[]>)[barrel] ?? []].sort();
}

const barrels = { session, permissions, transport, challenge, errors, nuxt, config } as const;

describe("the kit's seven barrels", () => {
  it("ships exactly seven barrels, plus the index", () => {
    expect(readdirSync(kitDir).filter(file => file.endsWith(".ts") && !file.endsWith(".spec.ts")).sort()).toEqual([
      "challenge.ts",
      "config.ts",
      "errors.ts",
      "index.ts",
      "nuxt.ts",
      "permissions.ts",
      "session.ts",
      "transport.ts",
    ]);
  });

  it.each(Object.keys(barrels) as Array<keyof typeof barrels>)(
    "%s exports every name #20 lists and nothing else at runtime",
    (name) => {
      expect(Object.keys(barrels[name]).sort()).toEqual(expected(name));
    },
  );

  it("index re-exports every barrel but nuxt, and nothing from nuxt", () => {
    const nonNuxt = [session, permissions, transport, challenge, errors, config].flatMap(barrel => Object.keys(barrel));

    expect(Object.keys(index).sort()).toEqual([...nonNuxt].sort());
    for (const name of Object.keys(nuxt)) {
      expect(index, name).not.toHaveProperty(name);
    }
  });

  it("no name is exported by two barrels, so `export *` in the index is unambiguous", () => {
    const all = Object.values(barrels).flatMap(barrel => Object.keys(barrel));

    expect(all.filter((name, i) => all.indexOf(name) !== i)).toEqual([]);
  });
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      return sourceFiles(path);
    }
    return path.endsWith(".ts") && !path.endsWith(".spec.ts") ? [path] : [];
  });
}

function importsOf(file: string): string[] {
  const source = readFileSync(file, "utf8");
  return [...source.matchAll(/^(?:import|export)\b[^;]*?\bfrom\s+"([^"]+)"/gms)].map(match => match[1]!);
}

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

/** Every bare or aliased specifier any file reachable from `entry` imports. */
function externalImports(entry: string): string[] {
  return [...new Set(relativeClosure(entry).flatMap(file => importsOf(file).filter(specifier => !specifier.startsWith("."))))].sort();
}

describe("the tiers (import closure)", () => {
  const nonNuxtBarrels = ["index", "session", "permissions", "transport", "challenge", "errors", "config"];

  it.each(nonNuxtBarrels)("kit/%s.ts reaches no Nuxt, no #app, no passkey transport, directly or through what it imports", (barrel) => {
    const offenders = relativeClosure(join(kitDir, `${barrel}.ts`)).flatMap(file =>
      importsOf(file)
        .filter(specifier =>
          specifier === "#app"
          || specifier === "#imports"
          || specifier.startsWith("nuxt")
          // `#layers/director-common/app/types/*` is allowed below: type-only, erased at build.
          || (specifier.startsWith("#layers/") && !specifier.startsWith("#layers/director-common/app/types/"))
          || specifier.startsWith("@simplewebauthn")
          || /transports\/passkey/.test(specifier),
        )
        .map(specifier => `${relative(appDir, file)} imports ${specifier}`),
    );

    expect(offenders).toEqual([]);
  });

  it("everything the non-Nuxt barrels reach outside the layer is `vue` and common's erased `Result` type", () => {
    expect(externalImports(join(kitDir, "index.ts"))).toEqual(["#layers/director-common/app/types/result", "vue"]);
  });

  it("kit/index.ts does not import kit/nuxt", () => {
    expect(relativeClosure(join(kitDir, "index.ts")).map(file => relative(kitDir, file))).not.toContain("nuxt.ts");
  });

  it("no barrel, kit/nuxt included, imports transports/passkey (that would pull @simplewebauthn/browser into the consumer's program)", () => {
    for (const file of readdirSync(kitDir).filter(entry => entry.endsWith(".ts") && !entry.endsWith(".spec.ts"))) {
      const reached = relativeClosure(join(kitDir, file)).flatMap(importsOf);

      expect(reached.filter(specifier => /transports\/passkey|@simplewebauthn/.test(specifier)), file).toEqual([]);
    }
  });

  it("only kit/nuxt reaches Nuxt", () => {
    const nuxtImports = externalImports(join(kitDir, "nuxt.ts")).filter(specifier => specifier === "#app" || specifier.startsWith("#layers/"));

    expect(nuxtImports.length).toBeGreaterThan(0);
  });
});

describe("the package ships the kit", () => {
  const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { files: string[] };

  it("package.json `files` includes app (so app/kit/**) and excludes specs", () => {
    expect(manifest.files).toContain("app");
    expect(manifest.files).toContain("!app/**/*.spec.ts");
    expect(manifest.files).toContain("transports");
    expect(manifest.files).toContain("!transports/**/*.spec.ts");
  });

  it("`npm pack --dry-run` lists the eight kit files and no spec", { timeout: 30_000 }, () => {
    const output = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      cwd: packageRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const [pack] = JSON.parse(output) as Array<{ files: Array<{ path: string }> }>;
    const shipped = pack!.files.map(file => file.path);

    expect(shipped.filter(path => path.startsWith("app/kit/")).sort()).toEqual([
      "app/kit/challenge.ts",
      "app/kit/config.ts",
      "app/kit/errors.ts",
      "app/kit/index.ts",
      "app/kit/nuxt.ts",
      "app/kit/permissions.ts",
      "app/kit/session.ts",
      "app/kit/transport.ts",
    ]);
    expect(shipped.filter(path => path.endsWith(".spec.ts"))).toEqual([]);
    expect(shipped).toContain("transports/passkey.ts");
  });
});

describe("the playground proves the surface", () => {
  const playground = join(repoRoot, "playground");
  const skipped = new Set(["node_modules", ".nuxt", ".output", ".data", "test-results", "playwright-report"]);

  function playgroundFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
      const path = join(dir, entry);
      if (skipped.has(entry)) {
        return [];
      }
      if (statSync(path).isDirectory()) {
        return playgroundFiles(path);
      }
      return /\.(ts|vue|mjs|js)$/.test(path) ? [path] : [];
    });
  }

  const files = playgroundFiles(playground);
  const identityImports = files.flatMap(file =>
    [...readFileSync(file, "utf8").matchAll(/["'`](#layers\/director-identity[^"'`]*)["'`]/g)]
      .map(match => ({ file: relative(repoRoot, file), specifier: match[1]! })),
  );

  it("has files to read (the grep is not vacuous)", () => {
    expect(files.length).toBeGreaterThan(10);
    expect(identityImports.length).toBeGreaterThan(3);
  });

  it("imports nothing from #layers/director-identity/app/(session|core|utils|api|errors)", () => {
    expect(
      identityImports.filter(({ specifier }) => /#layers\/director-identity\/app\/(session|core|utils|api|errors)/.test(specifier)),
    ).toEqual([]);
  });

  it("imports identity only from app/kit/** (plus the documented transports/passkey exception)", () => {
    const stray = identityImports.filter(({ specifier }) =>
      !/^#layers\/director-identity\/app\/kit\/(session|permissions|transport|challenge|errors|nuxt|config|index)$/.test(specifier)
      && specifier !== "#layers/director-identity/transports/passkey",
    );

    expect(stray).toEqual([]);
  });

  // Nuxt auto-imports everything exported from `app/composables/**`, kit export or not, so the
  // import grep above cannot see a composable used with no import line. This one can.
  it("uses no identity composable that is not a kit export, through auto-import", () => {
    // Nuxt auto-imports the exports of `app/composables/**` and `app/utils/**` alike.
    const exported = ["composables", "utils"].flatMap(dir => readdirSync(join(appDir, dir))
      .filter(file => file.endsWith(".ts") && !file.endsWith(".spec.ts"))
      .flatMap(file => [...readFileSync(join(appDir, dir, file), "utf8").matchAll(/^export (?:async )?(?:function|const|class) (\w+)/gm)].map(match => match[1]!)));
    const nonKit = exported.filter(name => !(name in nuxt));

    expect(nonKit, "the check is not vacuous").toEqual(expect.arrayContaining(["useIdentityAuthentication", "useIdentityTokenLifecycle", "noopIdentityLogger"]));

    const offenders = files.flatMap((file) => {
      const source = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      return nonKit.filter(name => new RegExp(`\\b${name}\\b`).test(source)).map(name => `${relative(repoRoot, file)} uses ${name}`);
    });

    expect(offenders).toEqual([]);
  });

  it("every kit path the playground imports exists", () => {
    for (const { specifier } of identityImports) {
      const path = join(packageRoot, specifier.replace("#layers/director-identity/", ""));

      expect(existsSync(`${path}.ts`), specifier).toBe(true);
    }
  });

  it("holds a second instance named \"bearer\" on createInMemoryTokens, beside the default", () => {
    const plugin = readFileSync(join(playground, "app/plugins/identityBearer.ts"), "utf8").replace(/^\s*\/\/.*$/gm, "");

    expect(plugin).toMatch(/name: "identityInstance:bearer"/);
    expect(plugin).toMatch(/createInMemoryTokens\(\)/);
    expect(plugin).not.toMatch(/createNuxtSessionStore|createIdentity\(/);
    expect(existsSync(join(playground, "app/pages/bearer.vue"))).toBe(true);
    expect(existsSync(join(playground, "e2e/bearer.spec.ts"))).toBe(true);
  });
});
