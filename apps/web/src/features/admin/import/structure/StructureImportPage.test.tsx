import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { MemoryRouter } from "react-router-dom";

import { PortalBackLink, PortalBackProvider } from "../../../../layouts/portal/PortalBackLink";
import { AuthProvider } from "../../../../lib/auth";
import { expectNoA11yViolations } from "../../../../lib/test/axe";
import { createTestSessionStore } from "../../../../lib/test/session";

import { structureSheets } from "./queries";

import type { ComponentType } from "react";

const IMPORT_ID = "00000000-0000-4000-8000-000000000001";
const ACTIVE_YEAR = "00000000-0000-4000-8000-0000000000a1";
const PLANNED_YEAR = "00000000-0000-4000-8000-0000000000a2";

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

function structureImport(overrides: Record<string, unknown> = {}) {
  return {
    id: IMPORT_ID,
    academic_year_id: ACTIVE_YEAR,
    academic_year_name: "2026-2027",
    uploaded_by: "u",
    uploaded_by_name: null,
    confirmed_by: null,
    status: "validated",
    file_name: "structure.xlsx",
    row_count: 3,
    create_rows: 1,
    exists_rows: 1,
    error_rows: 1,
    created_rows: null,
    skipped_rows: null,
    failed_rows: null,
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
    confirmed_at: null,
    rows: [
      row("grades", 2, { name_en: "Grade 1" }, "exists"),
      row("grades", 3, { name_en: "Grade 2" }, "create"),
      row(
        "teaching",
        2,
        { grade: "Grade 1", section: "A", subject: "Maths", teacher: "x@school.test" },
        "error",
        { issue: "unknown_teacher" },
      ),
    ],
    ...overrides,
  };
}

const getMock = mock((path: string) => {
  if (path === "/api/academics/years") {
    return Promise.resolve({
      data: {
        academic_years: [
          { id: ACTIVE_YEAR, name: "2026-2027", status: "active" },
          { id: PLANNED_YEAR, name: "2027-2028", status: "planned" },
          { id: "old", name: "2025-2026", status: "closed" },
        ],
        total: 3,
      },
    });
  }
  return Promise.resolve({ data: new Blob(["xlsx"]) });
});

const postMock = mock((path: string, _init?: { body?: Record<string, unknown> }) =>
  Promise.resolve({
    data: path.endsWith("/confirm")
      ? structureImport({
          status: "completed",
          created_rows: 1,
          skipped_rows: 0,
          failed_rows: 0,
          confirmed_at: "2026-12-01T00:01:00.000Z",
          rows: structureImport().rows.map((r) =>
            r.action === "create" ? { ...r, outcome: "created" } : r,
          ),
        })
      : structureImport(),
  }),
);

mock.module("../../../../lib/api", () => ({ api: { GET: getMock, POST: postMock } }));

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const REL_NS = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

/** A workbook of inline-string sheets: name -> rows of cells. */
function workbook(sheets: Record<string, string[][]>): ReturnType<typeof zipSync> {
  const names = Object.keys(sheets);
  const files: Record<string, Uint8Array> = {
    "xl/workbook.xml": strToU8(
      `<workbook ${NS} ${REL_NS}><sheets>${names
        .map((name, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join("")}</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names
        .map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml" Type="worksheet"/>`,
        )
        .join("")}</Relationships>`,
    ),
  };
  names.forEach((name, i) => {
    const rows = sheets[name]!.map(
      (cells, r) =>
        `<row r="${r + 1}">${cells
          .map((cell) => `<c t="inlineStr"><is><t>${cell}</t></is></c>`)
          .join("")}</row>`,
    ).join("");
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(
      `<worksheet ${NS}><sheetData>${rows}</sheetData></worksheet>`,
    );
  });
  return zipSync(files);
}

/** The bit of the route tree the shell's Back link walks: the page sits under Import data. */
const ROUTES = [
  { path: "/portal", children: [{ path: "admin/import" }, { path: "admin/import/structure" }] },
];

async function renderPage(entry = "/portal/admin/import/structure") {
  const { default: Page } = (await import("./StructureImportPage")) as { default: ComponentType };
  const store = await createTestSessionStore(["ORG_ADMIN"]);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider store={store}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={[entry]}>
            <PortalBackProvider>
              <PortalBackLink routes={() => ROUTES} />
              <main>
                <Page />
              </main>
            </PortalBackProvider>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

function pick(bytes: ReturnType<typeof zipSync>, name = "structure.xlsx") {
  const file = new File([bytes], name, {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  fireEvent.change(screen.getByLabelText("Structure file (Excel)"), { target: { files: [file] } });
}

afterEach(() => {
  cleanup();
  getMock.mockClear();
  postMock.mockClear();
});

describe("structureSheets", () => {
  test("keeps the four structure sheets by English or Arabic name, drops the rest", () => {
    const sheets = structureSheets(
      new Map([
        ["Grades", "name_en\n"],
        ["الشعب", "grade,section\n"],
        ["Instructions", "How to\n"],
        ["Example", "x\n"],
      ]),
    );
    expect(sheets).toEqual({ grades: "name_en\n", sections: "grade,section\n" });
  });
});

describe("StructureImportPage", () => {
  test("links to past imports", async () => {
    await renderPage();
    expect(screen.getByRole("link", { name: "Past imports" }).getAttribute("href")).toBe(
      "/portal/admin/import/structure/history",
    );
  });

  test("opened from the Import data hub, Back returns to the hub", async () => {
    await renderPage();
    expect(screen.getByRole("link", { name: "Back" }).getAttribute("href")).toBe(
      "/portal/admin/import",
    );
  });

  test("opened from Grades & sections, Back returns there", async () => {
    await renderPage("/portal/admin/import/structure?from=sections");
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Back" }).getAttribute("href")).toBe(
        "/portal/principal/sections",
      ),
    );
  });

  test("an unknown `from` is ignored and Back returns to the hub", async () => {
    for (const from of ["https%3A%2F%2Fevil.example", "%2Fportal%2Fadmin%2Fusers", "toString"]) {
      await renderPage(`/portal/admin/import/structure?from=${from}`);
      expect(screen.getByRole("link", { name: "Back" }).getAttribute("href")).toBe(
        "/portal/admin/import",
      );
      cleanup();
    }
  });

  test("downloads the template", async () => {
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Download Excel template" }));
    await waitFor(() => {
      expect(getMock.mock.calls.some(([path]) => path === "/api/imports/structure/template")).toBe(
        true,
      );
    });
  });

  test("uploads the workbook's sheets, previews them by sheet, confirms with a key", async () => {
    const { container } = await renderPage();
    await screen.findByRole("combobox", { name: /^Academic year/ });

    pick(
      workbook({
        Grades: [["name_en"], ["Grade 1"], ["Grade 2"]],
        Teaching: [
          ["grade", "section", "subject", "teacher"],
          ["Grade 1", "A", "Maths", "x@school.test"],
        ],
        Instructions: [["ignored"]],
      }),
    );

    const preview = await screen.findByRole("region", { name: "Preview" });
    const upload = postMock.mock.calls.find(([path]) => path === "/api/imports/structure/upload");
    expect(upload?.[1]?.body).toEqual({
      file_name: "structure.xlsx",
      academic_year_id: ACTIVE_YEAR,
      sheets: {
        grades: "name_en\nGrade 1\nGrade 2\n",
        teaching: "grade,section,subject,teacher\nGrade 1,A,Maths,x@school.test\n",
      },
    });
    expect(within(preview).getByText("To create").nextSibling?.textContent).toBe("1");

    const grades = screen.getByRole("region", { name: "Grades" });
    expect(within(grades).getByText("Already there")).toBeTruthy();
    expect(within(grades).getByText("Will be created")).toBeTruthy();
    const teaching = screen.getByRole("region", { name: "Teaching" });
    expect(within(teaching).getByText("No teacher has this email or staff number.")).toBeTruthy();
    await expectNoA11yViolations(container);

    fireEvent.click(screen.getByRole("button", { name: "Create what is missing" }));
    await screen.findByRole("region", { name: "Import result" });
    const confirmCall = postMock.mock.calls.find(([path]) => path.endsWith("/confirm"));
    expect(confirmCall?.[1]?.body?.idempotency_key).toMatch(/^[0-9a-f-]{36}$/);
    expect(screen.getByText("The school structure for 2026-2027 is imported.")).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "Grades" })).getByText("Created"),
    ).toBeTruthy();
  });

  test("a workbook without the structure sheets is refused before uploading", async () => {
    await renderPage();
    pick(workbook({ Students: [["admission_number"]] }));
    expect((await screen.findByRole("alert")).textContent).toContain("Use the template");
    expect(postMock).not.toHaveBeenCalled();
  });

  test("the year can be changed to a planned one; closed years are not offered", async () => {
    await renderPage();
    fireEvent.click(await screen.findByRole("combobox", { name: /^Academic year/ }));
    expect(screen.queryByRole("option", { name: "2025-2026" })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "2027-2028" }));
    pick(workbook({ Grades: [["name_en"], ["Grade 1"]] }));
    await screen.findByRole("region", { name: "Preview" });
    const upload = postMock.mock.calls.find(([path]) => path === "/api/imports/structure/upload");
    expect(upload?.[1]?.body?.academic_year_id).toBe(PLANNED_YEAR);
  });
});
