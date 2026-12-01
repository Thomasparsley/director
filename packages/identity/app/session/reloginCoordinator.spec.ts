import { describe, expect, it, vi } from "vitest";

import { createReloginCoordinator } from "./reloginCoordinator";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("createReloginCoordinator", () => {
  it("declines when no handler is registered", async () => {
    const coordinator = createReloginCoordinator();

    await expect(coordinator.prompt("auth-error")).resolves.toBe(false);
  });

  it("hands the reason to the handler and returns its answer", async () => {
    const coordinator = createReloginCoordinator();
    const handler = vi.fn().mockResolvedValue(true);
    coordinator.register(handler);

    await expect(coordinator.prompt("wake-expired")).resolves.toBe(true);
    expect(handler).toHaveBeenCalledWith("wake-expired");
  });

  it("shares one pending prompt: two concurrent prompts produce one handler call", async () => {
    const coordinator = createReloginCoordinator();
    const gate = deferred<boolean>();
    const handler = vi.fn(() => gate.promise);
    coordinator.register(handler);

    const first = coordinator.prompt("auth-error");
    const second = coordinator.prompt("wake-expired");
    gate.resolve(true);

    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(handler).toHaveBeenCalledOnce();
  });

  it("asks again once the pending prompt has settled", async () => {
    const coordinator = createReloginCoordinator();
    const handler = vi.fn().mockResolvedValue(false);
    coordinator.register(handler);

    await coordinator.prompt("auth-error");
    await coordinator.prompt("auth-error");

    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("unregistering restores decline", async () => {
    const coordinator = createReloginCoordinator();
    const handler = vi.fn().mockResolvedValue(true);
    const unregister = coordinator.register(handler);

    unregister();

    await expect(coordinator.prompt("auth-error")).resolves.toBe(false);
    expect(handler).not.toHaveBeenCalled();
  });

  it("declines a pending prompt when its handler is unregistered, and asks afresh afterwards", async () => {
    const coordinator = createReloginCoordinator();
    const unregister = coordinator.register(() => new Promise<boolean>(() => {}));

    const stuck = coordinator.prompt("auth-error");
    unregister();

    await expect(stuck).resolves.toBe(false);
    // Default path: nothing registered.
    await expect(coordinator.prompt("auth-error")).resolves.toBe(false);
    // A new handler is asked, not the dead pending prompt.
    const next = vi.fn().mockResolvedValue(true);
    coordinator.register(next);
    await expect(coordinator.prompt("auth-error")).resolves.toBe(true);
    expect(next).toHaveBeenCalledOnce();
  });

  it("keeps a pending prompt when a different handler is unregistered", async () => {
    const coordinator = createReloginCoordinator();
    const gate = deferred<boolean>();
    const unregisterOlder = coordinator.register(() => true);
    coordinator.register(() => gate.promise);

    const pending = coordinator.prompt("auth-error");
    unregisterOlder();
    gate.resolve(true);

    await expect(pending).resolves.toBe(true);
  });

  it("resolves false when the handler throws", async () => {
    const coordinator = createReloginCoordinator();
    coordinator.register(() => {
      throw new Error("dialog host is gone");
    });

    await expect(coordinator.prompt("auth-error")).resolves.toBe(false);
  });

  it("resolves false when the handler rejects, and is not stuck pending afterwards", async () => {
    const coordinator = createReloginCoordinator();
    const handler = vi.fn().mockRejectedValueOnce(new Error("nope")).mockResolvedValueOnce(true);
    coordinator.register(handler);

    await expect(coordinator.prompt("auth-error")).resolves.toBe(false);
    await expect(coordinator.prompt("auth-error")).resolves.toBe(true);
  });

  it("answers with the most recent handler, and unregistering it hands the seat back", async () => {
    const coordinator = createReloginCoordinator();
    const older = vi.fn().mockResolvedValue(true);
    const newer = vi.fn().mockResolvedValue(false);
    coordinator.register(older);
    const unregisterNewer = coordinator.register(newer);

    await expect(coordinator.prompt("auth-error")).resolves.toBe(false);
    unregisterNewer();
    await expect(coordinator.prompt("auth-error")).resolves.toBe(true);
  });

  it("unregistering an older handler leaves the newer one in place", async () => {
    const coordinator = createReloginCoordinator();
    const unregisterOlder = coordinator.register(() => true);
    coordinator.register(() => false);

    unregisterOlder();

    await expect(coordinator.prompt("auth-error")).resolves.toBe(false);
  });

  it("registering the same function twice gives two entries that unregister independently", async () => {
    const coordinator = createReloginCoordinator();
    const handler = vi.fn().mockResolvedValue(true);
    const first = coordinator.register(handler);
    const second = coordinator.register(handler);

    first();
    await expect(coordinator.prompt("auth-error")).resolves.toBe(true);
    second();
    await expect(coordinator.prompt("auth-error")).resolves.toBe(false);
  });
});
