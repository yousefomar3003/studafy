import { expect, test } from "@playwright/test";

import type { Page, Route } from "@playwright/test";

/**
 * Adding a sensitive field to a school record on a laptop screen. Ticking "Sensitive" opens a long
 * explanation inside the "Add a field" dialog; the dialog must still scroll inside itself so its
 * "Add field" button stays on screen. Before the fix the dialog's form grew past the bottom of the
 * window, the page behind it cannot scroll, and the button could not be reached.
 *
 * Runs against a stubbed backend, like `discipline-management.spec.ts`. Layout is the point, so
 * this lives here rather than in a happy-dom unit test, which computes no layout.
 */

const NOW = "2026-12-02T09:00:00.000Z";

function fakeAccessToken(roles: string[]): string {
  const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${segment({ alg: "RS256" })}.${segment({ sub: "admin-1", roles })}.signature`;
}

async function fulfillJson(route: Route, status: number, body: unknown) {
  await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

async function stubBackend(page: Page) {
  const created: Record<string, unknown>[] = [];
  // Registered first so the more specific handlers below win.
  await page.route("**/api/**", (route) => fulfillJson(route, 200, {}));
  await page.route("**/api/auth/refresh", (route) =>
    fulfillJson(route, 200, {
      access_token: fakeAccessToken(["ORG_ADMIN"]),
      expires_in: 3600,
      session_id: "session-1",
    }),
  );
  await page.route("**/api/record-templates/student", (route) =>
    fulfillJson(route, 200, {
      subject_kind: "student",
      published_version: 0,
      published_at: null,
      has_unpublished_changes: created.length > 0,
      fields: [],
    }),
  );
  await page.route("**/api/record-templates/student/fields", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    created.push(body);
    await fulfillJson(route, 201, {
      id: "field-1",
      archived: false,
      created_at: NOW,
      updated_at: NOW,
      published: false,
      sort_order: 1,
      label_suggests_sensitive: false,
      effective_retention_months: 12,
      options: [],
      ...body,
    });
  });
  return created;
}

test("a sensitive field can be added on a laptop-sized screen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const created = await stubBackend(page);

  await page.goto("/portal/admin/settings/records");
  await page.getByRole("button", { name: "Add field" }).click();

  const dialog = page.getByRole("dialog", { name: "Add a field" });
  await dialog.getByLabel("Label (English)").fill("National ID");
  await dialog.getByLabel("Label (Arabic)").fill("الرقم الوطني");
  await dialog.getByRole("checkbox", { name: "Sensitive" }).check();
  await expect(dialog.getByText("This field is handled as sensitive")).toBeVisible();

  // The dialog fits the window, and its own button is reachable without scrolling the page.
  const box = await dialog.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y + box!.height).toBeLessThanOrEqual(720);
  const add = dialog.getByRole("button", { name: "Add field" });
  await expect(add).toBeInViewport();

  await add.click();
  await expect(dialog).toBeHidden();
  expect(created).toHaveLength(1);
  expect(created[0]).toMatchObject({ label_en: "National ID", sensitivity: "sensitive" });
});
