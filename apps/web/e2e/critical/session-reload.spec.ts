import { expect, test } from "@playwright/test";

import { loginInBrowser } from "./support/auth";
import { PERSONAS } from "./support/personas";

/**
 * A page reloaded while its session refresh is in flight: the API has already spent the refresh
 * cookie, but the reply carrying the next one never reaches the browser. The next load presents the
 * spent cookie, and must stay signed in (SAD_13, "Lost replies").
 */
test("reloading while the session refresh is in flight keeps the user signed in", async ({
  page,
}) => {
  await loginInBrowser(page, PERSONAS.orgAdmin);

  let lostReplyStatus = 0;
  await page.route(
    "**/api/auth/refresh",
    async (route) => {
      // Sent outside the browser, so the new cookie in the reply is lost exactly as a reload loses it.
      const sent = route.request();
      const reply = await fetch(sent.url(), {
        method: sent.method(),
        headers: await sent.allHeaders(),
        body: sent.postData(),
      });
      lostReplyStatus = reply.status;
      await route.abort();
    },
    { times: 1 },
  );
  await page.reload();
  await expect.poll(() => lostReplyStatus).toBe(200);

  const refreshed = page.waitForResponse("**/api/auth/refresh");
  await page.goto("/portal");
  expect((await refreshed).status()).toBe(200);
  await page.waitForLoadState("networkidle");
  await expect(page).toHaveURL(/\/portal/);
});
