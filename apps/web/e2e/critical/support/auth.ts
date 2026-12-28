import { expect } from "@playwright/test";

import { API_BASE_URL } from "./ports";

import type { APIRequestContext, Page } from "@playwright/test";

/**
 * Drives a real browser through the mock OAuth login (see mock-route.ts and LoginPage.tsx's
 * "Continue with Mock" button, shown only when `VITE_ENABLE_MOCK_AUTH=true` — see the web
 * `webServer` env in playwright.critical.config.ts). This is the actual production login code path
 * with a real third provider swapped in, not a stub: a full-page redirect to `/api/auth/oauth/mock/
 * start`, on to the mock IdP's `/authorize`, back to `/api/auth/oauth/mock/callback`, which sets the
 * real HttpOnly refresh cookie and redirects to `/auth/callback`, which restores the session and
 * lands on `/portal`.
 */
export async function loginInBrowser(page: Page, email: string): Promise<void> {
  await page.goto(`/auth/login?login_hint=${encodeURIComponent(email)}`);
  await page.getByRole("button", { name: "Continue with Mock" }).click();
  await expect(page).toHaveURL(/\/portal/, { timeout: 15_000 });
  // Let the portal's own requests finish before a spec navigates on. One of them rotates the refresh
  // cookie; a navigation that aborts it leaves the browser with the spent token, which the API
  // treats as reuse and answers by ending the session.
  await page.waitForLoadState("networkidle");
}

/**
 * Obtains a bearer access token for a persona without a browser, for the steps of a journey that
 * have no web UI to drive (see the ST-246 journey catalog — several critical steps are
 * teacher/student/parent-only and exist only in the Flutter mobile app).
 *
 * Signs in the way the mobile app does (mobile-oauth-routes.ts), because teachers and students are
 * refused a web session (`MOBILE_ONLY_ROLES`): `/mobile-start` mints the state, `/mobile-authorize`
 * goes through the mock IdP and the server's callback to the app's `studafy://` deep link, and
 * `/mobile-exchange` redeems the one-time code that link carries.
 */
export async function apiLoginAs(request: APIRequestContext, email: string): Promise<string> {
  const oauth = `${API_BASE_URL}/api/auth/oauth/mock`;
  const started = await request.get(`${oauth}/mobile-start`);
  if (!started.ok()) {
    throw new Error(`mobile-start failed: ${started.status()} ${await started.text()}`);
  }
  const { state, nonce, code_challenge } = (await started.json()) as {
    state: string;
    nonce: string;
    code_challenge: string;
  };

  const authorize = new URLSearchParams({ state, nonce, code_challenge, login_hint: email });
  const deepLink = await followToDeepLink(request, `${oauth}/mobile-authorize?${authorize}`);
  const code = deepLink.searchParams.get("code");
  if (!code) throw new Error(`mock OAuth login for ${email} failed: ${deepLink.search}`);

  const exchanged = await request.post(`${oauth}/mobile-exchange`, {
    data: { code, state, nonce },
  });
  if (!exchanged.ok()) {
    throw new Error(
      `mobile-exchange for ${email} failed: ${exchanged.status()} ${await exchanged.text()}`,
    );
  }
  const body = (await exchanged.json()) as { access_token: string };
  return body.access_token;
}

/**
 * {@link apiLoginAs} for school admins: admin routes refuse a mobile session
 * (`CHANNEL_NOT_AUTHORIZED`), so this signs in as the web app does. Playwright's request context
 * follows the redirect chain and keeps the refresh cookie the callback sets, and
 * `POST /api/auth/refresh` hands back the access token that cookie is good for.
 */
export async function apiAdminLogin(request: APIRequestContext, email: string): Promise<string> {
  const started = await request.get(`${API_BASE_URL}/api/auth/oauth/mock/start`, {
    params: { login_hint: email },
  });
  if (!started.ok()) {
    throw new Error(
      `mock OAuth login for ${email} failed: ${started.status()} ${await started.text()}`,
    );
  }
  const refreshed = await request.post(`${API_BASE_URL}/api/auth/refresh`);
  if (!refreshed.ok()) {
    throw new Error(
      `POST /api/auth/refresh for ${email} failed: ${refreshed.status()} ${await refreshed.text()}`,
    );
  }
  return ((await refreshed.json()) as { access_token: string }).access_token;
}

/** Follows HTTP redirects one at a time until one leaves for the native app's own URL scheme. */
async function followToDeepLink(request: APIRequestContext, start: string): Promise<URL> {
  let url = new URL(start);
  for (let hop = 0; hop < 6; hop++) {
    const res = await request.get(url.toString(), { maxRedirects: 0 });
    const location = res.headers()["location"];
    if (!location) {
      throw new Error(`GET ${url.pathname} did not redirect: ${res.status()} ${await res.text()}`);
    }
    url = new URL(location, url);
    if (!url.protocol.startsWith("http")) return url;
  }
  throw new Error("mock OAuth redirects never reached the app deep link");
}

/**
 * Accepts the current Terms and Privacy Policy for a freshly activated account, then returns a new
 * token: the old one still carries the `legal_acceptance_pending` claim. Needs the refresh cookie
 * {@link apiActivateAndLoginAs} left on `request`. Seeded personas have already accepted
 * (db/seeds/e2e-critical-fixtures.ts).
 */
export async function acceptLegalDocuments(
  request: APIRequestContext,
  accessToken: string,
): Promise<string> {
  const profileRes = await request.get(`${API_BASE_URL}/api/account/profile`, {
    headers: bearer(accessToken),
  });
  expect(profileRes.ok()).toBe(true);
  const { legal_acceptance: current } = (await profileRes.json()) as {
    legal_acceptance: { terms_version: string; privacy_version: string };
  };
  const accepted = await request.post(`${API_BASE_URL}/api/account/legal-acceptance`, {
    headers: bearer(accessToken),
    data: { terms_version: current.terms_version, privacy_version: current.privacy_version },
  });
  expect(accepted.ok()).toBe(true);
  const refreshed = await request.post(`${API_BASE_URL}/api/auth/refresh`);
  expect(refreshed.ok()).toBe(true);
  return ((await refreshed.json()) as { access_token: string }).access_token;
}

/**
 * Activates a brand-new invitee via the mock OAuth provider without a browser, then returns a
 * bearer access token for the account it just created — the API-only counterpart to
 * {@link apiLoginAs} for a user who has never signed in before (see the invoice→payment journey,
 * which needs a freshly-registered, freshly-provisioned school no seeded persona belongs to).
 * Playwright's request context follows the web redirect chain and keeps the refresh cookie the
 * callback sets; `POST /api/auth/refresh` then hands back the access token. Web roles only.
 */
export async function apiActivateAndLoginAs(
  request: APIRequestContext,
  invitationToken: string,
  email: string,
): Promise<string> {
  const started = await request.get(
    `${API_BASE_URL}/api/auth/invitations/${invitationToken}/oauth/mock/start`,
    { params: { login_hint: email } },
  );
  if (!started.ok()) {
    throw new Error(
      `mock OAuth activation for ${email} failed: ${started.status()} ${await started.text()}`,
    );
  }

  const refreshed = await request.post(`${API_BASE_URL}/api/auth/refresh`);
  if (!refreshed.ok()) {
    throw new Error(
      `POST /api/auth/refresh after activating ${email} failed: ${refreshed.status()} ${await refreshed.text()}`,
    );
  }

  const body = (await refreshed.json()) as { access_token: string };
  return body.access_token;
}

/** `Authorization` header for a bearer token from {@link apiLoginAs}. */
export function bearer(accessToken: string): { Authorization: string } {
  return { Authorization: `Bearer ${accessToken}` };
}
