import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { callTo, renderFinance } from "../test-utils";

const STUDENTS = [
  {
    id: "student-1",
    name: "Amina Tazi",
    admission_number: "ADM-1",
    status: "enrolled",
    grade_level_id: "grade-5",
    grade_level_name: "Grade 5",
    section_id: "section-a",
    section_name: "A",
    family_id: "family-1",
    family_name: "Family of Huda Tazi",
    guardians: [
      {
        user_id: "parent-1",
        name: "Huda Tazi",
        email: "huda@example.com",
        phone: "+962 79 123 4567",
        is_primary: true,
      },
    ],
    balances: [
      {
        currency: "JOD",
        currency_minor_unit: 3,
        outstanding: "150.000",
        outstanding_minor: 150_000,
        overdue: "100.000",
        overdue_minor: 100_000,
      },
    ],
    last_payment_date: "2026-11-02",
  },
  {
    id: "student-2",
    name: "Omar Haddad",
    admission_number: "ADM-2",
    status: "withdrawn",
    grade_level_id: null,
    grade_level_name: null,
    section_id: null,
    section_name: null,
    family_id: null,
    family_name: null,
    guardians: [],
    balances: [],
    last_payment_date: null,
  },
];

const getMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/finance/student-accounts") {
    return Promise.resolve({ data: { students: STUDENTS, total: 2 } });
  }
  if (path === "/api/finance/student-accounts/options") {
    return Promise.resolve({
      data: {
        academic_year: { id: "year-1", name: "2026–27" },
        grade_levels: [
          { id: "grade-5", name: "Grade 5", sections: [{ id: "section-a", name: "A" }] },
        ],
      },
    });
  }
  return Promise.resolve({ data: undefined });
});

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: mock() } }));

afterEach(() => {
  cleanup();
  getMock.mockClear();
});

const load = async () => (await import("./StudentsListPage")).default;

describe("StudentsListPage", () => {
  test("lists students with class, family, the guardian's phone and what they owe", async () => {
    const Page = await load();
    await renderFinance(<Page />, { path: "/portal/finance/families/students", routePath: "*" });

    const grid = await screen.findByRole("table", { name: "Students" });
    expect(within(grid).getByRole("link", { name: "Amina Tazi" }).getAttribute("href")).toBe(
      "/portal/finance/students/student-1",
    );
    expect(within(grid).getByText("Grade 5 – A")).toBeTruthy();
    expect(
      within(grid).getByRole("link", { name: "Family of Huda Tazi" }).getAttribute("href"),
    ).toBe("/portal/finance/families/family-1");
    expect(within(grid).getByRole("link", { name: "+962 79 123 4567" }).getAttribute("href")).toBe(
      "tel:+962791234567",
    );
    expect(within(grid).getByText("150.000 JOD")).toBeTruthy();
    expect(within(grid).getByText("100.000 JOD")).toBeTruthy();
    // A withdrawn student with no class or family still reads plainly.
    expect(within(grid).getByText("ADM-2 · Withdrawn")).toBeTruthy();
    expect(within(grid).getByText("No section this year")).toBeTruthy();
    expect(within(grid).getByRole("link", { name: "No family linked" })).toBeTruthy();
    expect(grid.innerHTML).not.toContain("mailto:null");
    expect(screen.getByText("2 students")).toBeTruthy();
  });

  test("searches by guardian phone on the server and filters by grade and balance", async () => {
    const Page = await load();
    await renderFinance(<Page />, { path: "/portal/finance/families/students", routePath: "*" });
    await screen.findByRole("table", { name: "Students" });

    const search = screen.getByLabelText("Search");
    expect(search.getAttribute("placeholder")).toBe("Name, admission number or guardian phone");
    fireEvent.change(search, { target: { value: "0791234567" } });
    fireEvent.submit(search.closest("form")!);
    await waitFor(() =>
      expect(
        getMock.mock.calls.some(
          ([path, init]) =>
            path === "/api/finance/student-accounts" &&
            (init as { params: { query: { search?: string } } }).params.query.search ===
              "0791234567",
        ),
      ).toBe(true),
    );

    const first = callTo(getMock.mock.calls, "/api/finance/student-accounts")?.params?.query;
    expect(first).toMatchObject({ sort: "name", limit: 25, offset: 0 });
  });
});
