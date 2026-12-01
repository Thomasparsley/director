import { effectScope } from "vue";
import { describe, expect, it, vi } from "vitest";

import { bindWakeSignals } from "./bindWakeSignals";
import type { WakeSignalTargets } from "./bindWakeSignals";

function fakeTargets(visibilityState: DocumentVisibilityState = "visible") {
  const document = Object.assign(new EventTarget(), { visibilityState });
  const window = new EventTarget();
  return {
    document,
    window,
    targets: { document, window } as unknown as WakeSignalTargets,
  };
}

describe("bindWakeSignals", () => {
  it.each(["focus", "online", "pageshow"])("resyncs the lifecycle on window %s", (type) => {
    const { window, targets } = fakeTargets();
    const lifecycle = { resync: vi.fn() };
    const scope = effectScope();
    scope.run(() => bindWakeSignals(lifecycle, targets));

    window.dispatchEvent(new Event(type));

    expect(lifecycle.resync).toHaveBeenCalledOnce();
    scope.stop();
  });

  it("resyncs when the document becomes visible, not when it is hidden", () => {
    const { document, targets } = fakeTargets("hidden");
    const lifecycle = { resync: vi.fn() };
    const scope = effectScope();
    scope.run(() => bindWakeSignals(lifecycle, targets));

    document.dispatchEvent(new Event("visibilitychange"));
    expect(lifecycle.resync).not.toHaveBeenCalled();

    document.visibilityState = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(lifecycle.resync).toHaveBeenCalledOnce();
    scope.stop();
  });

  it("listens on the targets it was given and stops with the scope", () => {
    const { window, targets } = fakeTargets();
    const lifecycle = { resync: vi.fn() };
    const scope = effectScope();
    scope.run(() => bindWakeSignals(lifecycle, targets));

    scope.stop();
    window.dispatchEvent(new Event("focus"));

    expect(lifecycle.resync).not.toHaveBeenCalled();
  });
});
