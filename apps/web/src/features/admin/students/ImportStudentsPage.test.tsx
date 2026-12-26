import { ApiError } from "@studafy/api-client";
import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { MemoryRouter } from "react-router-dom";

import { expectNoA11yViolations } from "../../../lib/test/axe";

import type { ComponentType } from "react";

interface RequestInit {
  params?: { path?: Record<string, string> };
  body?: unknown;
}

const IMPORT_ID = "import-1";

const TEMPLATE_HEADERS = ["admission_number", "email", "first_name", "last_name"];
const TEMPLATE_MAPPING = {
  admission_number: "admission_number",
  email: "email",
  first_name: "first_name",
  last_name: "last_name",
};

function importRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: IMPORT_ID,
    school_id: "school-1",
    uploaded_by: "user-1",
    status: "validated",
    file_name: "students.csv",
    row_count: 2,
    valid_rows: 2,
    error_rows: 0,
    errors: [],
    summary: null,
    created_at: "2026-08-01T00:00:00.000Z",
    updated_at: "2026-08-01T00:00:00.000Z",
    confirmed_at: null,
    completed_at: null,
    confirmed_by: null,
    header_line: 1,
    source_headers: TEMPLATE_HEADERS,
    column_mapping: TEMPLATE_MAPPING,
    ...overrides,
  };
}

function importDiff() {
  return {
    import_id: IMPORT_ID,
    totals: {
      create: 1,
      update: 1,
      unchanged: 0,
      conflict: 0,
      parents_created: 0,
      links_created: 0,
      parent_conflicts: 0,
    },
    rows: [
      {
        line_number: 2,
        admission_number: "ADM-1",
        action: "create",
        changes: {},
        conflict: null,
        parent: null,
        parent_conflict: null,
        parent_group_line: null,
        parent_email: null,
        parent_name: null,
        link: null,
        records: [],
      },
      {
        line_number: 3,
        admission_number: "ADM-2",
        action: "update",
        changes: { first_name: { from: "Sam", to: "Samuel" } },
        conflict: null,
        parent: null,
        parent_conflict: null,
        parent_group_line: null,
        parent_email: null,
        parent_name: null,
        link: null,
        records: [],
      },
    ],
  };
}

let savedMappings: unknown[] = [];

/** The GET routes every review-step render hits, shared so a test overriding one path keeps the
 * others working. */
function defaultGet(path: string): Promise<unknown> {
  if (path === "/api/imports/students/template") {
    return Promise.resolve({ data: "admission_number,email\n" });
  }
  if (path === "/api/imports/students/mappings") {
    return Promise.resolve({ data: { mappings: savedMappings } });
  }
  if (path === "/api/imports/students/{importId}/diff") {
    return Promise.resolve({ data: importDiff() });
  }
  return Promise.resolve({ data: importRecord({ status: "completed" }) });
}

const getMock = mock((path: string, _init?: RequestInit) => defaultGet(path));
/** Staging the original file answers as a deployment without object storage does, so these tests
 * upload exactly as before; the test that keeps the original overrides it. */
const NO_STORAGE = new ApiError({
  status: 503,
  title: "Service Unavailable",
  code: "STORAGE_NOT_CONFIGURED",
  detail: null,
  instance: null,
  type: null,
  request_id: null,
  problem: null,
});

function defaultPost(path: string): Promise<unknown> {
  if (path === "/api/storage/uploads/request-upload") return Promise.reject(NO_STORAGE);
  return Promise.resolve({ data: importRecord({ status: "processing", confirmed_at: "now" }) });
}

const postMock = mock((path: string, _init?: RequestInit) => defaultPost(path));

const putMock = mock((_path: string, _init?: RequestInit) =>
  Promise.resolve<unknown>({ data: importRecord() }),
);

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: postMock, PUT: putMock } }));
mock.module("../../../lib/auth", () => ({
  sessionStore: { getToken: async () => "test-token" },
}));

/** Minimal fake standing in for the real `XMLHttpRequest` — `uploadStudentImportCsv` (queries.ts)
 * uses raw XHR (not the typed `api` client) so it can report real upload-progress events, which
 * `fetch`-based mocks like the ones above can't produce. */
class FakeXhr {
  static nextStatus = 201;
  static nextResponseBody: unknown = importRecord();
  static lastInstance: FakeXhr | null = null;
  static lastUrl = "";
  static lastBody: unknown = null;

  status = 0;
  response = "";
  upload: {
    onprogress:
      ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null;
  } = {
    onprogress: null,
  };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;

  open(_method: string, url: string) {
    FakeXhr.lastInstance = this;
    FakeXhr.lastUrl = url;
  }
  // `uploadStudentImportCsv` calls this for Content-Type/X-File-Name/Authorization; this test only
  // needs the response side, so recording headers isn't worth the extra state (see queries.test.ts's
  // FakeXhr for the version that does).
  setRequestHeader(_key: string, _value: string) {
    void _key;
  }
  getAllResponseHeaders() {
    return "content-type: application/json\r\n";
  }
  send(body: unknown) {
    FakeXhr.lastBody = body;
    setTimeout(() => {
      this.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
      this.upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 100 });
      this.status = FakeXhr.nextStatus;
      this.response = JSON.stringify(FakeXhr.nextResponseBody);
      this.onload?.();
    }, 0);
  }
}

// @ts-expect-error -- test double, not a full XMLHttpRequest implementation
globalThis.XMLHttpRequest = FakeXhr;

const loadImportStudentsPage = async () => (await import("./ImportStudentsPage")).default;

function renderPage(Page: ComponentType) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter>
          <Page />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

function uploadFile() {
  const file = new File(["admission_number,email\nADM-1,a@b.com"], "students.csv", {
    type: "text/csv",
  });
  const input = screen.getByLabelText("Student file (Excel or CSV)") as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
}

/** Picks `option` in the custom `Select` labelled `label` (a combobox button plus a listbox). */
function choose(label: string, option: string) {
  fireEvent.click(screen.getByRole("combobox", { name: new RegExp(`^${label}`) }));
  fireEvent.click(screen.getByRole("option", { name: option }));
}

afterEach(() => {
  cleanup();
  getMock.mockClear();
  getMock.mockImplementation((path: string) => defaultGet(path));
  postMock.mockClear();
  postMock.mockImplementation((path: string) => defaultPost(path));
  putMock.mockClear();
  savedMappings = [];
  FakeXhr.nextStatus = 201;
  FakeXhr.nextResponseBody = importRecord();
});

describe("ImportStudentsPage", () => {
  test("downloads the CSV template", async () => {
    await renderPage(await loadImportStudentsPage());

    fireEvent.click(screen.getByRole("button", { name: "CSV template" }));

    await waitFor(() => {
      expect(getMock.mock.calls.some(([path]) => path === "/api/imports/students/template")).toBe(
        true,
      );
    });
  });

  test("downloads the Excel template in the page's language", async () => {
    await renderPage(await loadImportStudentsPage());

    fireEvent.click(screen.getByRole("button", { name: "Download Excel template" }));

    await waitFor(() => {
      const call = getMock.mock.calls.find(([path]) => path === "/api/imports/students/template");
      expect(call?.[1]).toMatchObject({
        params: { query: { format: "xlsx", lang: "en" } },
        parseAs: "blob",
      });
    });
  });

  test("an Excel workbook is converted in the browser and uploaded as CSV", async () => {
    const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    const workbook = zipSync({
      "xl/workbook.xml": strToU8(
        `<workbook ${ns} xmlns:r="r"><sheets><sheet name="Students" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet ${ns}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Student number</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>007</t></is></c></row></sheetData></worksheet>`,
      ),
    });
    FakeXhr.nextResponseBody = importRecord({ status: "validated", valid_rows: 1, error_rows: 0 });

    await renderPage(await loadImportStudentsPage());
    const input = screen.getByLabelText("Student file (Excel or CSV)") as HTMLInputElement;
    const file = new File([workbook], "roll.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    fireEvent.change(input, { target: { files: [file] } });

    await screen.findByRole("region", { name: "Validation report" });
    const sent = FakeXhr.lastBody as File;
    expect(sent.name).toBe("roll.csv");
    expect(await sent.text()).toBe("Student number\n007\n");
  });

  test("a file that is not a workbook is refused with a reason, before any upload", async () => {
    FakeXhr.lastBody = null;
    await renderPage(await loadImportStudentsPage());
    const input = screen.getByLabelText("Student file (Excel or CSV)") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["not a zip"], "roll.xlsx")] } });

    expect(
      await screen.findByText(
        "That file isn't an Excel workbook we can read. Save it as .xlsx or .csv and try again.",
      ),
    ).toBeTruthy();
    expect(FakeXhr.lastBody).toBeNull();
  });

  test("uploads a CSV, shows upload progress, then the validation report", async () => {
    FakeXhr.nextResponseBody = importRecord({ status: "validated", valid_rows: 2, error_rows: 0 });

    await renderPage(await loadImportStudentsPage());
    uploadFile();

    expect(await screen.findByLabelText("Upload progress")).toBeTruthy();

    const report = within(await screen.findByRole("region", { name: "Validation report" }));
    expect(report.getByText("Rows in file")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Confirm import (2 students)" })).toBeTruthy();
  });

  test("renders one actionable row per validation error, downloadable as a report", async () => {
    FakeXhr.nextResponseBody = importRecord({
      status: "uploaded",
      valid_rows: 1,
      error_rows: 1,
      errors: [{ line: 3, field: "email", message: "Invalid email address." }],
    });

    await renderPage(await loadImportStudentsPage());
    uploadFile();

    const grid = within(await screen.findByRole("region", { name: "Row-level validation errors" }));
    expect(grid.getByText("3")).toBeTruthy();
    expect(grid.getByText("email")).toBeTruthy();
    expect(grid.getByText("Invalid email address.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download error report" })).toBeTruthy();

    const confirmButton = screen.getByRole("button", { name: "Confirm import (1 student)" });
    expect(confirmButton.hasAttribute("disabled")).toBe(false);
  });

  test("disables confirm when every row failed validation", async () => {
    FakeXhr.nextResponseBody = importRecord({
      status: "uploaded",
      valid_rows: 0,
      error_rows: 1,
      errors: [{ line: 2, field: "admission_number", message: "Required." }],
    });

    await renderPage(await loadImportStudentsPage());
    uploadFile();

    const confirmButton = await screen.findByRole("button", {
      name: "Confirm import (0 students)",
    });
    expect(confirmButton.hasAttribute("disabled")).toBe(true);
  });

  test("confirming a validated import polls through to a completed summary", async () => {
    FakeXhr.nextResponseBody = importRecord({ status: "validated", valid_rows: 2, error_rows: 0 });
    getMock.mockImplementation((path: string) => {
      if (path !== "/api/imports/students/{importId}") return defaultGet(path);
      return Promise.resolve<unknown>({
        data: importRecord({
          status: "completed",
          valid_rows: 2,
          summary: {
            students_created: 2,
            students_skipped: 0,
            parents_created: 1,
            parents_linked: 1,
          },
        }),
      });
    });

    await renderPage(await loadImportStudentsPage());
    uploadFile();

    fireEvent.click(await screen.findByRole("button", { name: "Confirm import (2 students)" }));

    await waitFor(() => {
      expect(
        postMock.mock.calls.some(([path]) => path === "/api/imports/students/{importId}/confirm"),
      ).toBe(true);
    });

    expect(await screen.findByText("Import complete.")).toBeTruthy();
    const summary = within(screen.getByRole("region", { name: "Import summary" }));
    expect(summary.getByText("Students created")).toBeTruthy();
    expect(summary.getByText("2")).toBeTruthy();
  });

  test("shows a failure panel and lets the user start over", async () => {
    FakeXhr.nextResponseBody = importRecord({ status: "validated", valid_rows: 2, error_rows: 0 });
    postMock.mockImplementation((path: string) =>
      path === "/api/storage/uploads/request-upload"
        ? defaultPost(path)
        : Promise.resolve<unknown>({ data: importRecord({ status: "failed" }) }),
    );

    await renderPage(await loadImportStudentsPage());
    uploadFile();
    fireEvent.click(await screen.findByRole("button", { name: "Confirm import (2 students)" }));

    expect(
      await screen.findByText(
        "The import failed while processing. No students were created from this file.",
      ),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Start a new import" }));
    expect(await screen.findByLabelText("Student file (Excel or CSV)")).toBeTruthy();
  });

  test("maps a non-template CSV end to end: suggest, fix, apply, preview, confirm", async () => {
    FakeXhr.nextResponseBody = importRecord({
      status: "uploaded",
      valid_rows: 0,
      error_rows: 2,
      header_line: 3,
      source_headers: ["Student ID", "Given Name", "Apellido", "Contact"],
      // What the server suggests from its alias list: everything but the last name.
      column_mapping: {
        admission_number: "Student ID",
        first_name: "Given Name",
      },
      errors: [{ line: 3, field: "last_name", message: 'Map a column to "last_name".' }],
    });
    putMock.mockImplementation((_path: string, init?: RequestInit) =>
      Promise.resolve<unknown>({
        data: importRecord({
          status: "validated",
          header_line: 3,
          source_headers: ["Student ID", "Given Name", "Apellido", "Contact"],
          column_mapping: (init?.body as { column_mapping: unknown }).column_mapping,
          updated_at: "2026-08-01T00:01:00.000Z",
        }),
      }),
    );

    await renderPage(await loadImportStudentsPage());
    uploadFile();

    const mapping = within(await screen.findByRole("region", { name: "Column mapping" }));
    expect(
      mapping.getByText("4 columns found on line 3 of students.csv.", { exact: false }),
    ).toBeTruthy();
    // "Given Name" and "Student ID" are aliases the server matched.
    expect(mapping.getAllByText("High: known alternative name")).toHaveLength(2);
    expect(mapping.getByText("2 of 3 required fields mapped. Missing: Last name.")).toBeTruthy();

    const confirm = screen.getByRole("button", { name: /^Confirm import/ });
    expect(confirm.hasAttribute("disabled")).toBe(true);
    expect(
      screen.getByText(
        "Map a column to every required field before confirming. Missing: Last name.",
      ),
    ).toBeTruthy();
    // No preview for a mapping that stages no records.
    expect(screen.queryByRole("region", { name: "Import preview" })).toBeNull();

    choose("Last name", "Apellido");
    expect(mapping.getByText("3 of 3 required fields mapped.")).toBeTruthy();
    expect(mapping.getByText("Chosen manually")).toBeTruthy();
    expect(
      screen.getByText("You changed the mapping. Apply it to re-check the file before confirming."),
    ).toBeTruthy();

    fireEvent.click(mapping.getByRole("button", { name: "Apply mapping" }));

    await waitFor(() => expect(putMock).toHaveBeenCalledTimes(1));
    const [path, init] = putMock.mock.calls[0]!;
    expect(path).toBe("/api/imports/students/{importId}/mapping");
    expect(init?.body).toEqual({
      column_mapping: {
        admission_number: "Student ID",
        first_name: "Given Name",
        last_name: "Apellido",
      },
      save_as: undefined,
    });

    const preview = within(await screen.findByRole("region", { name: "Import preview" }));
    expect(await preview.findByText("New students")).toBeTruthy();
    expect(preview.getByText("First name: Sam → Samuel")).toBeTruthy();

    const enabledConfirm = screen.getByRole("button", { name: "Confirm import (2 students)" });
    expect(enabledConfirm.hasAttribute("disabled")).toBe(false);
  });

  test("applies a saved mapping in one click and hides ones that don't fit the file", async () => {
    savedMappings = [
      {
        id: "mapping-1",
        name: "SIS export",
        column_mapping: TEMPLATE_MAPPING,
        created_by: "user-1",
        created_at: "2026-08-01T00:00:00.000Z",
        updated_at: "2026-08-01T00:00:00.000Z",
      },
      {
        id: "mapping-2",
        name: "Old export",
        column_mapping: { ...TEMPLATE_MAPPING, status: "Enrolment" },
        created_by: "user-1",
        created_at: "2026-08-01T00:00:00.000Z",
        updated_at: "2026-08-01T00:00:00.000Z",
      },
    ];
    FakeXhr.nextResponseBody = importRecord({ column_mapping: {} });

    await renderPage(await loadImportStudentsPage());
    uploadFile();
    await screen.findByRole("region", { name: "Column mapping" });

    fireEvent.click(await screen.findByRole("combobox", { name: /^Use a saved mapping/ }));
    const unfit = screen.getByRole("option", { name: "Old export (columns not in this file)" });
    expect(unfit.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("option", { name: "SIS export" }));

    await waitFor(() => expect(putMock).toHaveBeenCalledTimes(1));
    expect(putMock.mock.calls[0]![1]?.body).toEqual({
      column_mapping: TEMPLATE_MAPPING,
      save_as: undefined,
    });
  });

  test("saves the mapping under a name, and keeps the name when the server refuses it", async () => {
    putMock.mockImplementation(() =>
      Promise.reject(Object.assign(new Error("Conflict"), { status: 409 })),
    );

    await renderPage(await loadImportStudentsPage());
    uploadFile();
    const mapping = within(await screen.findByRole("region", { name: "Column mapping" }));

    const name = mapping.getByLabelText("Save as (optional)") as HTMLInputElement;
    fireEvent.change(name, { target: { value: "SIS export" } });
    fireEvent.click(mapping.getByRole("button", { name: "Save mapping" }));

    await waitFor(() => expect(putMock).toHaveBeenCalledTimes(1));
    expect(putMock.mock.calls[0]![1]?.body).toEqual({
      column_mapping: TEMPLATE_MAPPING,
      save_as: "SIS export",
    });
    expect(await screen.findByText("Couldn't apply the mapping. Please try again.")).toBeTruthy();
    expect(name.value).toBe("SIS export");
  });

  test("the mapping step has no accessibility violations", async () => {
    const { container } = await renderPage(await loadImportStudentsPage());
    uploadFile();
    await screen.findByRole("region", { name: "Import preview" });
    await screen.findByText("New students");

    await expectNoA11yViolations(container);
  });

  test("the preview reports PARENT_ACCOUNT_EXISTS, groups siblings and masks sensitive columns", async () => {
    FakeXhr.nextResponseBody = importRecord({ status: "validated", valid_rows: 3, error_rows: 0 });
    const row = (overrides: Record<string, unknown>) => ({
      action: "create",
      changes: {},
      conflict: null,
      parent: null,
      parent_conflict: null,
      parent_group_line: null,
      parent_email: null,
      parent_name: null,
      link: null,
      records: [],
      ...overrides,
    });
    getMock.mockImplementation((path: string) => {
      if (path === "/api/imports/students/{importId}/diff") {
        return Promise.resolve({
          data: {
            import_id: IMPORT_ID,
            totals: {
              create: 3,
              update: 0,
              unchanged: 0,
              conflict: 0,
              parents_created: 1,
              links_created: 2,
              parent_conflicts: 1,
            },
            rows: [
              row({
                line_number: 2,
                admission_number: "S-1",
                parent: "create",
                parent_group_line: 2,
                link: "create",
                records: [
                  {
                    field_id: "f1",
                    label_en: "Bus stop",
                    label_ar: "موقف",
                    value: "Gate 3",
                    mask: null,
                  },
                  {
                    field_id: "f2",
                    label_en: "National ID",
                    label_ar: "الهوية",
                    value: null,
                    mask: "•••• 67-1",
                  },
                ],
              }),
              row({
                line_number: 3,
                admission_number: "S-2",
                parent: "sibling",
                parent_group_line: 2,
                link: "create",
              }),
              row({
                line_number: 4,
                admission_number: "S-3",
                parent: "conflict",
                parent_conflict: "PARENT_ACCOUNT_EXISTS",
              }),
            ],
          },
        });
      }
      return defaultGet(path);
    });

    await renderPage(await loadImportStudentsPage());
    uploadFile();

    const preview = within(await screen.findByRole("region", { name: "Import preview" }));
    expect(await preview.findByText(/National ID: •••• 67-1/)).toBeTruthy();
    expect(preview.getByText(/Bus stop: Gate 3/)).toBeTruthy();
    expect(preview.getByText(/Joins the new parent created on line 2/)).toBeTruthy();
    expect(preview.getByText(/already belongs to an account, so no link is made/)).toBeTruthy();
    expect(preview.getByRole("status").textContent).toContain(
      "Guardians tab or the Family links page",
    );
  });

  test("offers template fields as columns and explains that document fields are not imported", async () => {
    FakeXhr.nextResponseBody = importRecord({
      status: "validated",
      valid_rows: 1,
      error_rows: 0,
      source_headers: [...TEMPLATE_HEADERS, "National ID"],
    });
    getMock.mockImplementation((path: string) => {
      if (path === "/api/record-forms/{subjectKind}") {
        return Promise.resolve({
          data: {
            subject_kind: "student",
            version: 1,
            fields: [
              {
                id: "f2",
                field_type: "short_text",
                label_en: "National ID",
                label_ar: "الهوية",
                help_en: null,
                help_ar: null,
                required: false,
                options: [],
                sort_order: 0,
                visibility: "staff_only",
                sensitivity: "sensitive",
                has_expiry: false,
              },
              {
                id: "f3",
                field_type: "document",
                label_en: "Birth certificate",
                label_ar: "شهادة الميلاد",
                help_en: null,
                help_ar: null,
                required: true,
                options: [],
                sort_order: 1,
                visibility: "staff_only",
                sensitivity: "standard",
                has_expiry: false,
              },
            ],
          },
        });
      }
      return defaultGet(path);
    });

    await renderPage(await loadImportStudentsPage());
    uploadFile();

    expect(await screen.findByRole("heading", { name: "Student record fields" })).toBeTruthy();
    expect(screen.getByText(/Sensitive: encrypted, and shown masked/)).toBeTruthy();
    expect(
      screen.getByText(/Birth certificate is a document field and cannot be imported/),
    ).toBeTruthy();
    choose("National ID", "National ID");
    expect(screen.getByRole("button", { name: "Apply mapping" })).toBeTruthy();
  });
  test("keeps the original file: stages the same bytes as text/csv, then names it on upload", async () => {
    const fetchMock = mock(
      async (_url: string, _init?: RequestInit & { headers?: unknown }) =>
        new Response(null, { status: 200 }),
    );
    const realFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    postMock.mockImplementation((path: string) =>
      path === "/api/storage/uploads/request-upload"
        ? Promise.resolve({
            data: {
              upload_url: "https://storage.example/put?signed",
              storage_key: "temp/school-1/obj-1/students.csv",
            },
          })
        : defaultPost(path),
    );
    try {
      await renderPage(await loadImportStudentsPage());
      uploadFile();
      expect(await screen.findByText("Rows in file")).toBeTruthy();

      const [, staged] = postMock.mock.calls.find(
        ([path]) => path === "/api/storage/uploads/request-upload",
      )!;
      expect(
        (staged as { body: { content_class: string; content_type: string } }).body,
      ).toMatchObject({
        content_class: "import.source",
        content_type: "text/csv",
      });
      expect(fetchMock.mock.calls[0]![0]).toBe("https://storage.example/put?signed");
      expect(FakeXhr.lastUrl).toContain(
        `source_key=${encodeURIComponent("temp/school-1/obj-1/students.csv")}`,
      );
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
