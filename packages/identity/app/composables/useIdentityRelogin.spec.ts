import { effectScope } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetNuxtAppStub, useNuxtApp } from "../../test/nuxtApp";
import { createReloginCoordinator } from "../session/reloginCoordinator";

import { useIdentityRelogin } from "./useIdentityRelogin";

describe("useIdentityRelogin", () => {
  let relogin: ReturnType<typeof createReloginCoordinator>;

  beforeEach(() => {
    resetNuxtAppStub();
    relogin = createReloginCoordinator();
    (useNuxtApp() as Record<string, unknown>).$identityInstance = { session: { relogin } };
  });

  it("registers the handler with the instance's coordinator", async () => {
    const handler = vi.fn().mockResolvedValue(true);
    const scope = effectScope();
    scope.run(() => useIdentityRelogin(handler));

    await expect(relogin.prompt("auth-error")).resolves.toBe(true);
    expect(handler).toHaveBeenCalledWith("auth-error");
    scope.stop();
  });

  it("unregisters when the component scope is disposed", async () => {
    const handler = vi.fn().mockResolvedValue(true);
    const scope = effectScope();
    scope.run(() => useIdentityRelogin(handler));

    scope.stop();

    await expect(relogin.prompt("auth-error")).resolves.toBe(false);
    expect(handler).not.toHaveBeenCalled();
  });

  it("returns an unregister function for dropping the handler sooner", async () => {
    const scope = effectScope();
    const unregister = scope.run(() => useIdentityRelogin(() => true))!;

    unregister();

    await expect(relogin.prompt("auth-error")).resolves.toBe(false);
    scope.stop();
  });
});
