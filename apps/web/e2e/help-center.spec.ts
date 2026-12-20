import { expect, test } from "@playwright/test";

/**
 * Public help-center smoke check: `/help` (home + article routes) renders through the real Vite
 * bundle — lazy tree-shaken page chunks, Markdown rendering, and the `/docs/help` raw imports that
 * only exist in the browser build. No `RequireAuth` wrapper or API stubs needed; the help center is
 * public by design (see the `/help` group in `src/app/routes.tsx`).
 */
test("help center home lists every published article category", async ({ page }) => {
  await page.goto("/help");

  await expect(page.getByRole("heading", { name: "Help center" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Onboarding guide/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Timetable\b/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Add a student\b/ })).toBeVisible();
});

test("help article renders Markdown with its canonical heading anchors", async ({ page }) => {
  await page.goto("/help/onboarding-guide");

  await expect(page.locator("#help-article-title")).toBeVisible();
  // The article's own `# Onboarding guide` line is not rendered a second time under the page title.
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Phase 1: Foundations" })).toBeVisible();

  await expect(page.getByRole("heading", { name: "Phase 1: Foundations" })).toHaveAttribute(
    "id",
    "phase-1-foundations",
  );
});

test("Do it now is not offered to a signed-out reader", async ({ page }) => {
  await page.goto("/help/add-student");

  await expect(page.locator("#help-article-title")).toHaveText("Add a student");
  await expect(page.getByRole("link", { name: "Do it now" })).toHaveCount(0);
});

test("a deep link to a heading of an article opens at that heading", async ({ page }) => {
  await page.goto("/help/onboarding-guide#phase-5-go-live");

  await expect(page.getByRole("heading", { name: "Phase 5: Go live" })).toBeVisible();
});
