import { effectScope } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createIdentityActivity } from "./createIdentityActivity";

describe("createIdentityActivity", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function build(idleAfterMs: number) {
    const scope = effectScope();
    const activity = scope.run(() => createIdentityActivity({ timing: { idleAfterMs } }))!;
    return { activity, scope };
  }

  it("goes idle after exactly the idleAfterMs it was given", () => {
    const { activity, scope } = build(1_000);

    expect(activity.isIdle.value).toBe(false);
    vi.advanceTimersByTime(999);
    expect(activity.isIdle.value).toBe(false);
    vi.advanceTimersByTime(1);
    expect(activity.isIdle.value).toBe(true);
    scope.stop();
  });

  it("does not use any other threshold", () => {
    const { activity, scope } = build(60_000);

    vi.advanceTimersByTime(30_000);

    expect(activity.isIdle.value).toBe(false);
    scope.stop();
  });
});
