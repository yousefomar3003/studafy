import { ApiError } from "@studafy/api-client";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter, useLocation } from "react-router-dom";

import { expectNoA11yViolations } from "../../lib/test/axe";

import type { ComponentType } from "react";

/** Where the setup reminder email's unsubscribe link lands. `../../lib/api` is stubbed. */

const LINK_HEX = "0123456789abcdef".repeat(4);

const postMock = mock((_path: string, _init?: unknown) =>
  Promise.resolve<unknown>({ data: undefined }),
);
mock.module("../../lib/api", () => ({ api: { POST: postMock } }));

const loadPage = async (): Promise<ComponentType> =>
  (await import("./UnsubscribeSetupRemindersPage")).default;

function CurrentUrl() {
  const { pathname, hash } = useLocation();
  return <span data-testid="url">{`${pathname}${hash}`}</span>;
}

async function renderAt(url: string) {
  const Page = await loadPage();
  return render(
    <MemoryRouter initialEntries={[url]}>
      <main>
        <Page />
      </main>
      <CurrentUrl />
    </MemoryRouter>,
  );
}

function apiError(status: number, code: string) {
  return new ApiError({
    status,
    title: "Error",
    code: code as never,
    detail: "Server detail",
    instance: null,
    type: null,
    request_id: "req-1",
    problem: null,
  });
}

const stopButton = () => screen.getByRole("button", { name: "Stop setup reminder emails" });

afterEach(() => {
  cleanup();
  postMock.mockReset();
  postMock.mockImplementation(() => Promise.resolve({ data: undefined }));
});

describe("UnsubscribeSetupRemindersPage", () => {
  test("sends nothing until the button is pressed, and drops the token from the URL", async () => {
    await renderAt(`/setup-reminders/unsubscribe#token=${LINK_HEX}`);

    expect(stopButton()).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();
    expect(screen.getByTestId("url").textContent).toBe("/setup-reminders/unsubscribe");
  });

  test("pressing the button stops the reminders (204)", async () => {
    await renderAt(`/setup-reminders/unsubscribe#token=${LINK_HEX}`);

    fireEvent.click(stopButton());

    expect(await screen.findByRole("heading", { name: "Setup reminders are off" })).toBeTruthy();
    expect(postMock).toHaveBeenCalledWith("/api/setup/reminders/unsubscribe", {
      body: { token: LINK_HEX },
    });
    expect(screen.getByRole("status").textContent).toContain("won't send you");
  });

  test("an unknown token (404) says the link is not valid", async () => {
    postMock.mockImplementationOnce(() => Promise.reject(apiError(404, "RESOURCE_NOT_FOUND")));
    await renderAt(`/setup-reminders/unsubscribe#token=${LINK_HEX}`);

    fireEvent.click(stopButton());

    expect((await screen.findByRole("alert")).textContent).toContain("not valid");
    expect(screen.queryByRole("button", { name: "Stop setup reminder emails" })).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/auth/login");
  });

  test("any other failure is a generic error, and the button stays to retry", async () => {
    postMock.mockImplementationOnce(() => Promise.reject(apiError(500, "INTERNAL_ERROR")));
    await renderAt(`/setup-reminders/unsubscribe#token=${LINK_HEX}`);

    fireEvent.click(stopButton());

    expect((await screen.findByRole("alert")).textContent).toContain("Something went wrong");
    fireEvent.click(stopButton());
    expect(await screen.findByRole("heading", { name: "Setup reminders are off" })).toBeTruthy();
    expect(postMock).toHaveBeenCalledTimes(2);
  });

  test("a link without a token says it is incomplete and sends nothing", async () => {
    await renderAt("/setup-reminders/unsubscribe");

    expect(screen.getByRole("alert").textContent).toContain("incomplete");
    expect(screen.queryByRole("button")).toBeNull();
    expect(postMock).not.toHaveBeenCalled();
  });

  test("a malformed token is not valid, without asking the server", async () => {
    await renderAt("/setup-reminders/unsubscribe#token=NOT-A-LINK_HEX");

    expect(screen.getByRole("alert").textContent).toContain("not valid");
    expect(postMock).not.toHaveBeenCalled();
  });

  test("has no accessibility violations", async () => {
    const { container } = await renderAt(`/setup-reminders/unsubscribe#token=${LINK_HEX}`);
    await expectNoA11yViolations(container);
  });
});
