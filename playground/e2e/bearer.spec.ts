import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { gotoHydrated } from "./helpers";

// Against /bearer: a second identity instance named "bearer", whose token is held in memory
// (createInMemoryTokens), beside the default instance that /identity signs in with cookies.

async function signInBearer(page: Page) {
  await page.getByLabel("Username").fill("bearer");
  await page.getByLabel("Password").fill("bearer");
  await page.getByTestId("bearer-signin").click();
  await expect(page.getByTestId("bearer-user")).toContainText("Bearer User");
}

test("the bearer instance starts anonymous, beside a default instance of its own", async ({ page }) => {
  await gotoHydrated(page, "/bearer");

  await expect(page.getByTestId("bearer-status")).toContainText("anonymous");
  await expect(page.getByTestId("default-status")).toHaveText("Default instance: anonymous");
  await expect(page.getByTestId("bearer-signin")).toBeVisible();
});

test("signing in holds the token in memory: no cookie is written, the default instance is untouched, and a reload drops it", async ({ page, context }) => {
  await gotoHydrated(page, "/bearer");
  await signInBearer(page);

  await expect(page.getByTestId("bearer-status")).toContainText("authenticated");
  await expect(page.getByTestId("default-status")).toContainText("anonymous");
  expect(await context.cookies()).toEqual([]);

  await page.reload();
  await expect(page.getByTestId("bearer-status")).toContainText("anonymous");
  await expect(page.getByTestId("bearer-signin")).toBeVisible();
});

test("signing out clears the bearer session", async ({ page }) => {
  await gotoHydrated(page, "/bearer");
  await signInBearer(page);

  await page.getByTestId("bearer-signout").click();

  await expect(page.getByTestId("bearer-status")).toContainText("anonymous");
  await expect(page.getByTestId("bearer-signin")).toBeVisible();
});

test("wrong credentials surface an error and stay anonymous", async ({ page }) => {
  await gotoHydrated(page, "/bearer");

  await page.getByLabel("Username").fill("bearer");
  await page.getByLabel("Password").fill("wrong");
  await page.getByTestId("bearer-signin").click();

  await expect(page.getByRole("alert")).toContainText("Login failed");
  await expect(page.getByTestId("bearer-status")).toContainText("anonymous");
});

// Two instances, two logins: signing the default instance in (cookies) leaves the bearer instance
// anonymous, and signing the bearer in leaves the default's session where it was.
test("the default instance's login does not leak into the bearer instance, nor the reverse", async ({ page }) => {
  await gotoHydrated(page, "/identity");
  await page.getByLabel("Username").fill("demo");
  await page.getByLabel("Password").fill("demo");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Signed in as")).toContainText("Demo User");

  await page.getByRole("link", { name: "Bearer" }).click();
  await expect(page.getByTestId("bearer-status")).toContainText("anonymous");
  await expect(page.getByTestId("default-status")).toContainText("authenticated");

  await signInBearer(page);
  await expect(page.getByTestId("default-status")).toContainText("authenticated");
  await expect(page.getByTestId("bearer-status")).toContainText("authenticated");
});
