import { expect, type Page } from "@playwright/test";

/**
 * `page.goto`, then wait until the Vue app has hydrated (the playground's
 * `hydrated.client` plugin sets `data-hydrated` on <html>). Use this in any spec that
 * clicks or fills right after navigating: the server-rendered markup is interactive-
 * looking before hydration, and an action that lands on it is lost.
 *
 * The marker is set once, on the first load. It is not a per-page signal: after a
 * client-side navigation (a nav-link click) it is already `true` and says nothing about the
 * new page, so assert on that page's own content instead.
 */
export async function gotoHydrated(page: Page, url: string) {
  const response = await page.goto(url);
  await expect(page.locator("html[data-hydrated='true']")).toBeAttached();
  return response;
}
