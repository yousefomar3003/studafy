import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider } from "../../../lib/auth";
import { expectNoA11yViolations } from "../../../lib/test/axe";
import { createTestSessionStore } from "../../../lib/test/session";

import type { ComponentType } from "react";

/**
 * Import teachers: the shared import page (title, the three steps), a file of teachers with no
 * email needed, a missing or wrong phone refused before anything is sent, and an accessibility pass.
 */

const postMock = mock((_path: string, init: { body: Record<string, unknown> }) =>
  Promise.resolve<unknown>({
    data: { id: "teacher-9", user_id: "33333333-3333-4333-8333-333333333333", ...init.body },
  }),
);
mock.module("../../../lib/api", () => ({
  api: {
    GET: mock(() => Promise.resolve<unknown>({ data: undefined })),
    POST: postMock,
  },
}));

async function renderPage(path = "/portal/admin/teachers/import") {
  const Page: ComponentType = (await import("./TeachersImportPage")).default;
  const store = await createTestSessionStore(["ORG_ADMIN"]);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider store={store}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>
            <main>
              <Page />
            </main>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

function upload(csv: string) {
  const region = screen.getByRole("region", { name: "Import teachers" });
  const input = region.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File([csv], "teachers.csv")] } });
  return region;
}

afterEach(() => {
  cleanup();
  postMock.mockClear();
});

describe("TeachersImportPage", () => {
  test("is laid out like every import: title and the three steps", async () => {
    await renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Import teachers" })).toBeTruthy();
    const steps = screen.getByRole("list", { name: "Import steps" });
    expect(
      within(steps)
        .getAllByRole("listitem")
        .map((step) => step.textContent),
    ).toEqual(["1Upload your file", "2Check the preview", "3Import"]);
    expect(
      within(steps).getByText("Upload your file").closest("li")?.getAttribute("aria-current"),
    ).toBe("step");
  });

  test("imports teachers from a file, with no email needed", async () => {
    await renderPage();
    const region = upload(
      "display_name,employee_number,phone,email\nRana Khaled,EMP-7,٠٥٠١٢٣٤٥٦٧,\n",
    );

    fireEvent.click(await within(region).findByRole("button", { name: "Import 1 row" }));
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    expect(postMock.mock.calls[0]![0]).toBe("/api/teachers");
    expect(postMock.mock.calls[0]![1].body).toEqual({
      display_name: "Rana Khaled",
      employee_number: "EMP-7",
      phone: "0501234567",
      employment_status: "active",
    });
    expect(await within(region).findByRole("button", { name: "Import another file" })).toBeTruthy();
  });

  test("a teacher's phone is required", async () => {
    await renderPage();
    const region = upload(
      "display_name,employee_number,phone\nRana Khaled,EMP-7,\nSami Aziz,EMP-8,call me\n",
    );

    expect(await within(region).findByText(/Phone is required/)).toBeTruthy();
    expect(within(region).getByText(/Phone must be a phone number/)).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();
  });

  test("has no accessibility violations", async () => {
    const { container } = await renderPage();
    await expectNoA11yViolations(container);
  });
});
