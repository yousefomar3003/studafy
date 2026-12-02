import { PERMISSIONS } from "@studafy/constants";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { AuthProvider, createSessionStore, RequirePermission } from "../../../../lib/auth";
import { expectNoA11yViolations } from "../../../../lib/test/axe";

import type { SessionTokens } from "../../../../lib/auth";
import type { ReactNode } from "react";

const CONFIRMED_ID = "00000000-0000-4000-8000-000000000001";
const PREVIEW_ID = "00000000-0000-4000-8000-000000000002";
const OLDER_ID = "00000000-0000-4000-8000-000000000003";
const YEAR = "00000000-0000-4000-8000-0000000000a1";
const HISTORY = "/portal/admin/import/structure/history";

function row(
  sheet: string,
  line: number,
  source: Record<string, string>,
  action: string,
  extra: Record<string, unknown> = {},
) {
  return {
    sheet,
    line_number: line,
    source,
    parsed: {},
    action,
    issue: null,
    outcome: null,
    outcome_issue: null,
    ...extra,
  };
}

function summary(overrides: Record<string, unknown> = {}) {
  return {
    id: CONFIRMED_ID,
    academic_year_id: YEAR,
    academic_year_name: "2026-2027",
    uploaded_by: "00000000-0000-4000-8000-0000000000u1",
    uploaded_by_name: "Huda Admin",
    confirmed_by: "00000000-0000-4000-8000-0000000000u1",
    status: "completed",
    file_name: "structure.xlsx",
    row_count: 3,
    create_rows: 1,
    exists_rows: 1,
    error_rows: 1,
    created_rows: 1,
    skipped_rows: 0,
    failed_rows: 0,
    created_at: "2026-12-01T09:00:00.000Z",
    updated_at: "2026-12-01T09:05:00.000Z",
    confirmed_at: "2026-12-01T09:05:00.000Z",
    ...overrides,
  };
}

const previewSummary = summary({
  id: PREVIEW_ID,
  file_name: "draft.xlsx",
  status: "validated",
  uploaded_by_name: null,
  confirmed_by: null,
  created_rows: null,
  skipped_rows: null,
  failed_rows: null,
  confirmed_at: null,
  create_rows: 4,
  exists_rows: 2,
  error_rows: 0,
  created_at: "2026-12-02T09:00:00.000Z",
});

const rows = [
  row("grades", 2, { name_en: "Grade 1" }, "exists"),
  row("grades", 3, { name_en: "Grade 2" }, "create", { outcome: "created" }),
  row(
    "teaching",
    2,
    { grade: "Grade 1", section: "A", subject: "Maths", teacher: "x@school.test" },
    "error",
    { issue: "unknown_teacher" },
  ),
];

let listPages: Record<string, { imports: unknown[]; next_cursor: string | null }> = {};
let detail: unknown = null;

function defaultLists() {
  return {
    first: { imports: [previewSummary, summary()], next_cursor: "cursor-2" },
    "cursor-2": {
      imports: [summary({ id: OLDER_ID, file_name: "older.xlsx" })],
      next_cursor: null,
    },
  };
}

const getMock = mock(
  (
    path: string,
    init?: { params?: { query?: { cursor?: string }; path?: { importId?: string } } },
  ) => {
    if (path === "/api/imports/structure") {
      return Promise.resolve({ data: listPages[init?.params?.query?.cursor ?? "first"] });
    }
    if (path === "/api/imports/structure/{importId}") {
      return Promise.resolve({ data: detail });
    }
    return Promise.resolve({ data: undefined });
  },
);
const postMock = mock(() => Promise.resolve({ data: undefined }));

mock.module("../../../../lib/api", () => ({ api: { GET: getMock, POST: postMock } }));

function fakeJwt(payload: unknown): string {
  const segment = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${segment({ alg: "RS256" })}.${segment(payload)}.signature`;
}

/** Signed in as `role` through the real session store, behind the route's permission guard. */
async function renderAs(role: string, path: string, routePath: string, page: ReactNode) {
  const store = createSessionStore({
    refreshClient: {
      refresh: async (): Promise<SessionTokens> => ({
        accessToken: fakeJwt({ roles: [role], sub: "user-current" }),
        expiresAt: Date.now() + 3_600_000,
        sessionId: "session-1",
      }),
      logout: async () => undefined,
    },
  });
  await store.restore();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider store={store}>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <main>
            <Routes>
              <Route
                path={routePath}
                element={
                  <RequirePermission permission={PERMISSIONS.STUDENT_IMPORT}>
                    {page}
                  </RequirePermission>
                }
              />
              <Route path="/portal" element={<p>Portal home</p>} />
            </Routes>
          </main>
        </MemoryRouter>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

async function renderHistory(role = "ORG_ADMIN") {
  const Page = (await import("./StructureImportHistoryPage")).default;
  return renderAs(role, HISTORY, HISTORY, <Page />);
}

async function renderDetail(role = "ORG_ADMIN") {
  const Page = (await import("./StructureImportDetailPage")).default;
  return renderAs(role, `${HISTORY}/${CONFIRMED_ID}`, `${HISTORY}/:importId`, <Page />);
}

afterEach(() => {
  cleanup();
  getMock.mockClear();
  listPages = defaultLists();
  detail = { ...summary(), rows };
});

listPages = defaultLists();
detail = { ...summary(), rows };

describe("StructureImportHistoryPage", () => {
  test("lists imports newest first, linking each to its rows, and pages on", async () => {
    const { container } = await renderHistory();
    const table = await screen.findByRole("table", { name: "School structure imports" });
    const bodyRows = within(table).getAllByRole("row").slice(1);
    expect(bodyRows).toHaveLength(2);

    const [draft, confirmed] = bodyRows as [HTMLElement, HTMLElement];
    expect(within(draft).getByRole("link", { name: "draft.xlsx" }).getAttribute("href")).toBe(
      `${HISTORY}/${PREVIEW_ID}`,
    );
    expect(within(draft).getByText("Preview only")).toBeTruthy();
    expect(within(draft).getByText("4 to create · 2 already there · 0 with errors")).toBeTruthy();
    expect(within(draft).getByText("Unknown")).toBeTruthy();
    expect(within(draft).getByText("Not confirmed")).toBeTruthy();

    expect(within(confirmed).getByText("Imported")).toBeTruthy();
    expect(within(confirmed).getByText("2026-2027")).toBeTruthy();
    expect(within(confirmed).getByText("Huda Admin")).toBeTruthy();
    expect(within(confirmed).getByText("1 created · 1 already there · 1 with errors")).toBeTruthy();
    await expectNoA11yViolations(container);

    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByRole("link", { name: "older.xlsx" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    expect(
      getMock.mock.calls.some(
        ([path, init]) =>
          path === "/api/imports/structure" && init?.params?.query?.cursor === "cursor-2",
      ),
    ).toBe(true);
  });

  test("says so when nothing has been imported", async () => {
    listPages = { first: { imports: [], next_cursor: null } };
    await renderHistory();
    expect(await screen.findByText("No school structure file has been uploaded yet.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  test("shows an error when the history cannot be loaded", async () => {
    getMock.mockImplementationOnce(() => Promise.reject(new Error("down")));
    await renderHistory();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The import history could not be loaded.",
    );
  });

  test("a role without the import permission is sent away", async () => {
    await renderHistory("PRINCIPAL");
    expect(await screen.findByText("Portal home")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Past structure imports" })).toBeNull();
    expect(getMock).not.toHaveBeenCalled();
  });
});

describe("StructureImportDetailPage", () => {
  test("shows a confirmed import's rows by sheet, read-only", async () => {
    const { container } = await renderDetail();
    expect(
      await screen.findByRole("heading", { name: "Structure import: structure.xlsx" }),
    ).toBeTruthy();
    expect(screen.getByRole("region", { name: "Import result" })).toBeTruthy();
    const grades = screen.getByRole("region", { name: "Grades" });
    expect(within(grades).getByText("Created")).toBeTruthy();
    expect(within(grades).getByText("Already there")).toBeTruthy();
    const teaching = screen.getByRole("region", { name: "Teaching" });
    expect(within(teaching).getByText("No teacher has this email or staff number.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(
      getMock.mock.calls.some(
        ([path, init]) =>
          path === "/api/imports/structure/{importId}" &&
          init?.params?.path?.importId === CONFIRMED_ID,
      ),
    ).toBe(true);
    await expectNoA11yViolations(container);
  });

  test("an unconfirmed import shows its preview and says it was never confirmed", async () => {
    detail = { ...previewSummary, rows: rows.map((r) => ({ ...r, outcome: null })) };
    await renderDetail();
    expect(await screen.findByRole("region", { name: "Preview" })).toBeTruthy();
    expect(screen.getByText(/never confirmed, so nothing from it was created/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create what is missing" })).toBeNull();
  });

  test("shows an error when the import cannot be loaded", async () => {
    getMock.mockImplementationOnce(() => Promise.reject(new Error("gone")));
    await renderDetail();
    expect((await screen.findByRole("alert")).textContent).toBe("This import could not be loaded.");
    expect(screen.getByRole("link", { name: "Back to past imports" })).toBeTruthy();
  });

  test("a role without the import permission is sent away", async () => {
    await renderDetail("PRINCIPAL");
    await waitFor(() => expect(screen.getByText("Portal home")).toBeTruthy());
    expect(getMock).not.toHaveBeenCalled();
  });
});
