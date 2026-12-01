import { beforeEach, expect, it } from "vitest";

import { makeFakeJar, makeTab, makeFakeClock, makeFakeLock, makeJarApi, selectJarBackend } from "./__testing__/crossTabDoubles";

// #11's cross-tab specs, unchanged, over the `localStorage` token adapter instead of the cookie
// adapter. Only the jar double differs: it keeps the three fields in the real `localStorage`, and
// every tab's store reads them from there. Each spec file has its own module registry, so picking
// the backend here does not reach the cookie run of the same specs.
selectJarBackend("localStorage");

beforeEach(() => localStorage.clear());

it("really runs on localStorage: a tab sees what is written there, and only after syncTokens()", () => {
  const clock = makeFakeClock();
  const jar = makeFakeJar({ present: false, hasRefresh: false });
  const tab = makeTab({ jar, locks: makeFakeLock(), api: makeJarApi(jar, { clock }), clock });
  expect(tab.store.sharedAcrossTabs).toBe(true);

  localStorage.setItem("fake.access", "token");
  expect(tab.store.hasAccessToken.value).toBe(false);
  tab.store.syncTokens();

  expect(tab.store.hasAccessToken.value).toBe(true);
});

await import("./sessionServiceCrossTab.spec");
await import("./sessionServiceRefusals.spec");
