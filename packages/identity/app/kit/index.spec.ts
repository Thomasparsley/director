import { describe, expect, it, vi } from "vitest";

// The fixture for "`kit/index.ts` imports cleanly with no Nuxt and no `@simplewebauthn/browser`".
// Both modules are replaced by factories that throw the moment anything imports them, so this file
// passes only if nothing the barrel reaches does. (`architecture.spec.ts` checks the same through
// the import graph; this one executes it.)
vi.mock("#app", () => {
  throw new Error("the kit's non-Nuxt barrels must not import #app");
});
vi.mock("@simplewebauthn/browser", () => {
  throw new Error("no kit barrel may import @simplewebauthn/browser");
});

describe("app/kit/index.ts, with Nuxt and @simplewebauthn/browser unavailable", () => {
  it("imports cleanly and carries the tier-0 blocks", async () => {
    const kit = await import("./index");

    expect(kit.createIdentitySession).toBeTypeOf("function");
    expect(kit.createInMemoryTokens).toBeTypeOf("function");
    expect(kit.runStepUp).toBeTypeOf("function");
    expect(kit.resolveIdentityOptions).toBeTypeOf("function");
    expect(kit.makePasskeyApiClient).toBeTypeOf("function");
  });

  it.each(["session", "permissions", "transport", "challenge", "errors", "config"])(
    "the %s barrel imports cleanly on its own",
    async (barrel) => {
      await expect(import(`./${barrel}.ts`)).resolves.toBeDefined();
    },
  );

  it("does not carry anything from kit/nuxt", async () => {
    const kit = await import("./index");

    for (const name of ["createIdentity", "identityPluginSetup", "createNuxtSessionStore", "useIdentity", "useIdentityRelogin"]) {
      expect(kit, name).not.toHaveProperty(name);
    }
  });
});
