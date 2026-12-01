import { useEventListener } from "@vueuse/core";

import type { IdentityTokenLifecycle } from "../session/identityInstance";

export interface WakeSignalTargets {
  document: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">
  window: Pick<Window, "addEventListener" | "removeEventListener">
}

/**
 * Re-evaluates the token lifecycle on every way a suspended tab can come back. On a phone,
 * hiding the browser and reopening it minutes later fires `visibilitychange` (and `pageshow`
 * when the page comes back from the bfcache): that is the moment to re-check the token instead
 * of trusting a timer that never ran.
 *
 * Tier 1: it takes the `document` and `window` it listens on, so a spec can hand it fakes. The
 * listeners go away with the current effect scope. Call it only for an instance that has a
 * lifecycle; an instance without one leaves nothing listening.
 */
export function bindWakeSignals(lifecycle: Pick<IdentityTokenLifecycle, "resync">, targets: WakeSignalTargets): void {
  useEventListener(targets.document, "visibilitychange", () => {
    if (targets.document.visibilityState === "visible") {
      lifecycle.resync();
    }
  });
  useEventListener(targets.window, "focus", () => lifecycle.resync());
  useEventListener(targets.window, "online", () => lifecycle.resync());
  useEventListener(targets.window, "pageshow", () => lifecycle.resync());
}
