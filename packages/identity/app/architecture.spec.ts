import { readdirSync, readFileSync, statSync } from "node:fs";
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
