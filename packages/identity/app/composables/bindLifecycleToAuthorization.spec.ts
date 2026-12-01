import { effectScope, nextTick, ref } from "vue";
import { describe, expect, it, vi } from "vitest";

import { bindLifecycleToAuthorization } from "./bindLifecycleToAuthorization";

function instanceOf(lifecycle: unknown, isAuthorized = ref(false)) {
  return {
    isAuthorized,
    instance: {
      viewer: { isAuthorized },
      session: { lifecycle },
    } as unknown as Parameters<typeof bindLifecycleToAuthorization>[0],
  };
}

describe("bindLifecycleToAuthorization", () => {
  it("pauses while unauthorized, resumes when authorization arrives and pauses again when it goes", async () => {
    const lifecycle = { resume: vi.fn(), pause: vi.fn() };
    const { instance, isAuthorized } = instanceOf(lifecycle);
    const scope = effectScope();
    scope.run(() => bindLifecycleToAuthorization(instance));

    expect(lifecycle.pause).toHaveBeenCalledOnce();

    isAuthorized.value = true;
    await nextTick();
    expect(lifecycle.resume).toHaveBeenCalledOnce();

    isAuthorized.value = false;
    await nextTick();
    expect(lifecycle.pause).toHaveBeenCalledTimes(2);
    scope.stop();
  });

  it("starts the lifecycle at once for an already authorized viewer", () => {
    const lifecycle = { resume: vi.fn(), pause: vi.fn() };
    const { instance } = instanceOf(lifecycle, ref(true));
    const scope = effectScope();
    scope.run(() => bindLifecycleToAuthorization(instance));

    expect(lifecycle.resume).toHaveBeenCalledOnce();
    scope.stop();
  });

  it("leaves no watcher behind for an instance built without a lifecycle", async () => {
    const { instance, isAuthorized } = instanceOf(undefined);
    const scope = effectScope();
    const handle = scope.run(() => bindLifecycleToAuthorization(instance))!;

    // The scope tracks every effect created inside it, a watcher included.
    expect((scope as unknown as { effects: unknown[] }).effects).toHaveLength(0);
    isAuthorized.value = true;
    await nextTick();
    expect(() => handle.stop()).not.toThrow();
    scope.stop();
  });

  it("does hold a watcher in the scope when there is a lifecycle (so the check above means something)", () => {
    const { instance } = instanceOf({ resume: vi.fn(), pause: vi.fn() });
    const scope = effectScope();
    scope.run(() => bindLifecycleToAuthorization(instance));

    expect((scope as unknown as { effects: unknown[] }).effects.length).toBeGreaterThan(0);
    scope.stop();
  });
});
