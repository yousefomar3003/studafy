import { FINANCE_AUDIT_TABLES } from "@studafy/audit-reporting";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { i18next } from "../../../lib/i18n/i18next";
import ar from "../../../lib/i18n/locales/ar/finance.json";
import en from "../../../lib/i18n/locales/en/finance.json";
import { localeStore } from "../../../lib/i18n/store";
import { expectNoA11yViolations } from "../../../lib/test/axe";
import { callTo, renderFinance } from "../test-utils";

import { FINANCE_ACTIVITY_AREA_LABEL_KEYS, FINANCE_ACTIVITY_AREAS } from "./events";

const NOW = "2026-12-15T09:30:00.000Z";

function entry(overrides: Record<string, unknown>) {
  return {
    id: crypto.randomUUID(),
    created_at: NOW,
    action: "insert",
    actor_id: "user-2",
    actor_name: "Lina Haddad",
    actor_email: "lina@school.example",
    target_table: "payment_cache",
    target_id: "00000000-0000-4000-8000-000000000001",
    client_ip: null,
    user_agent: null,
    request_id: null,
    old_values: null,
    new_values: { amount_minor: 125000, payment_mode: "cash" },
    ...overrides,
  };
}

let items: Record<string, unknown>[] = [];

const getMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/audit/logs") {
    return Promise.resolve({
      data: {
        generated_at: NOW,
        filter: {},
        limit: 100,
        items,
        next_cursor: null,
        has_more: false,
        school_currency: { code: "JOD", minor_unit: 3 },
      },
    });
  }
  if (path === "/api/audit/logs/export/{jobId}") {
    return Promise.resolve({ data: { ...JOB, status: "completed" } });
  }
  return Promise.resolve({ data: undefined });
});

const JOB = {
  id: "00000000-0000-4000-8000-0000000000aa",
  file_format: "csv",
  status: "queued",
  created_at: NOW,
  completed_at: null,
  download_url: null,
  download_url_expires_at: null,
  failure_message: null,
};
const postMock = mock((_path: string, _init?: unknown) => Promise.resolve({ data: JOB }));

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: postMock } }));

afterEach(async () => {
  cleanup();
  localeStore.setLocale("en");
  await act(() => i18next.changeLanguage("en"));
  getMock.mockClear();
  postMock.mockClear();
});

const load = async () => (await import("./FinanceActivityPage")).default;

function lastLogQuery() {
  const calls = getMock.mock.calls.filter((args) => args[0] === "/api/audit/logs");
  return (calls.at(-1)?.[1] as { params: { query: Record<string, unknown> } }).params.query;
}

describe("FinanceActivityPage", () => {
  test("lists only finance activity, in words, newest first", async () => {
    items = [
      entry({}),
      entry({
        action: "insert",
        target_table: "late_fee_charges",
        actor_id: null,
        actor_name: null,
        actor_email: null,
      }),
      entry({ action: "update", target_table: "school_late_fee_settings" }),
    ];
    const Page = await load();
    await renderFinance(<Page />);

    expect(await screen.findByText("Recorded a payment")).toBeTruthy();
    expect(screen.getByText("Charged a late fee")).toBeTruthy();
    expect(screen.getByText("Changed late fee settings")).toBeTruthy();
    expect(screen.getByText("Automatic")).toBeTruthy();
    expect(screen.queryByText(/payment_cache/)).toBeNull();
    expect(lastLogQuery()).toMatchObject({ scope: "finance" });
  });

  test("filters by area", async () => {
    items = [entry({})];
    const Page = await load();
    await renderFinance(<Page />);
    await screen.findByText("Recorded a payment");

    fireEvent.click(screen.getByRole("combobox", { name: /Area/ }));
    fireEvent.click(screen.getByRole("option", { name: "Payroll" }));
    await waitFor(() =>
      expect(lastLogQuery()).toMatchObject({ scope: "finance", area: "payroll" }),
    );
  });

  test("shows what changed, with field names in words", async () => {
    items = [entry({})];
    const Page = await load();
    await renderFinance(<Page />);

    fireEvent.click(await screen.findByRole("button", { name: "View changes" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("What changed")).toBeTruthy();
    expect(within(dialog).getByText("Amount")).toBeTruthy();
    // No currency on the record: the school's, at its three decimals.
    expect(within(dialog).getByText("125.000 JOD")).toBeTruthy();
    expect(within(dialog).getByText("Payment method")).toBeTruthy();
    expect(within(dialog).getByText("Cash")).toBeTruthy();
    expect(within(dialog).queryByText("Amount minor")).toBeNull();
    expect(within(dialog).queryByText("125000")).toBeNull();
  });

  test("hides bookkeeping fields and folds references under technical details", async () => {
    items = [
      entry({
        new_values: {
          amount_minor: 2500,
          currency: "SAR",
          status: "pending",
          school_id: "00000000-0000-4000-8000-0000000000cc",
          created_at: NOW,
          erpnext_doctype: "Payment Entry",
          erpnext_payment_entry_id: "ACC-PAY-2026-00012",
          student_id: "00000000-0000-4000-8000-0000000000dd",
          confirmed: true,
        },
      }),
    ];
    const Page = await load();
    await renderFinance(<Page />);

    fireEvent.click(await screen.findByRole("button", { name: "View changes" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("25.00 SAR")).toBeTruthy();
    expect(within(dialog).getByText("Pending")).toBeTruthy();
    // Never named: the fallback is the stored name in words, the value Yes/No.
    expect(within(dialog).getByText("Confirmed")).toBeTruthy();
    expect(within(dialog).getByText("Yes")).toBeTruthy();
    for (const hidden of [/School id/i, /Created at/i, /Erpnext doctype/i, "Payment Entry"]) {
      expect(within(dialog).queryByText(hidden)).toBeNull();
    }

    const technical = within(dialog)
      .getByText("Technical details", { selector: "summary" })
      .closest("details")!;
    expect(technical.open).toBe(false);
    expect(within(technical).getByText("Payment reference")).toBeTruthy();
    expect(within(technical).getByText("ACC-PAY-2026-00012")).toBeTruthy();
    expect(within(technical).getByText("Student ID")).toBeTruthy();
  });

  test("shows what changed in Arabic", async () => {
    localeStore.setLocale("ar");
    await act(() => i18next.changeLanguage("ar"));
    items = [
      entry({
        action: "update",
        target_table: "payroll_runs",
        old_values: { status: "draft" },
        new_values: { status: "approved", period: "2026-11", employee_count: 12 },
      }),
    ];
    const Page = await load();
    await renderFinance(<Page />);

    fireEvent.click(await screen.findByRole("button", { name: "عرض التغييرات" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("الحالة")).toBeTruthy();
    expect(within(dialog).getByText("الشهر")).toBeTruthy();
    expect(within(dialog).getByText("عدد الموظفين المدفوع لهم")).toBeTruthy();
    expect(
      within(dialog).getByText(
        new Intl.DateTimeFormat("ar", { year: "numeric", month: "long" }).format(
          new Date(2026, 10, 1),
        ),
      ),
    ).toBeTruthy();
  });

  test("in Arabic an amount keeps its order: 125.000 JOD, never JOD 125.000", async () => {
    localeStore.setLocale("ar");
    await act(() => i18next.changeLanguage("ar"));
    items = [entry({})];
    const Page = await load();
    await renderFinance(<Page />);

    fireEvent.click(await screen.findByRole("button", { name: "عرض التغييرات" }));
    const dialog = await screen.findByRole("dialog");
    // Isolated twice over: the amount left to right inside its line, the line in its own <bdi>.
    const amount = within(dialog).getByText("\u2066125.000 JOD\u2069");
    expect(amount.tagName).toBe("BDI");
  });

  test("a change made only of references says so", async () => {
    items = [
      entry({
        action: "update",
        target_table: "expense_cache",
        old_values: { attachment_storage_key: "a", erpnext_name: "ACC-PINV-1" },
        new_values: { attachment_storage_key: "b", erpnext_name: "ACC-PINV-2" },
      }),
    ];
    const Page = await load();
    await renderFinance(<Page />);

    fireEvent.click(await screen.findByRole("button", { name: "View changes" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Only reference numbers changed/)).toBeTruthy();
    expect(within(dialog).queryByText(/Attachment storage key/i)).toBeNull();
  });

  test("says so when there is no finance activity in the period", async () => {
    items = [];
    const Page = await load();
    await renderFinance(<Page />);

    expect(await screen.findByText("No finance activity in this period.")).toBeTruthy();
  });

  test("exports the activity on screen", async () => {
    items = [entry({})];
    const Page = await load();
    await renderFinance(<Page />);
    await screen.findByText("Recorded a payment");

    fireEvent.click(screen.getByRole("combobox", { name: /Area/ }));
    fireEvent.click(screen.getByRole("option", { name: "Refunds" }));
    fireEvent.click(screen.getByRole("button", { name: "Export (CSV)" }));
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    expect(callTo(postMock.mock.calls, "/api/audit/logs/export")?.body).toMatchObject({
      scope: "finance",
      area: "refunds",
    });
  });

  test("has no accessibility violations", async () => {
    items = [entry({}), entry({ action: "update", target_table: "payroll_runs" })];
    const Page = await load();
    const { container } = await renderFinance(<Page />);
    await screen.findByText("Recorded a payment");
    await expectNoA11yViolations(container);
  });

  test("no export button without auditLog:export", async () => {
    items = [];
    const Page = await load();
    await renderFinance(<Page />, { roles: ["SUPPORT_AGENT"] });
    await screen.findByText("No finance activity in this period.");
    expect(screen.queryByRole("button", { name: "Export (CSV)" })).toBeNull();
  });
});

describe("finance activity strings", () => {
  const catalogs = { en, ar } as const;

  test("every finance table has a description in English and Arabic", () => {
    for (const [lang, catalog] of Object.entries(catalogs)) {
      const events = new Map(Object.entries(catalog.activity.events)) as Map<
        string,
        { default?: string }
      >;
      const missing = [...FINANCE_AUDIT_TABLES].filter((table) => !events.get(table)?.default);
      expect({ lang, missing }).toEqual({ lang, missing: [] });
    }
  });

  test("every area is listed and labelled", () => {
    expect(new Set<string>(FINANCE_ACTIVITY_AREAS)).toEqual(
      new Set(Object.keys(FINANCE_ACTIVITY_AREA_LABEL_KEYS)),
    );
    for (const catalog of Object.values(catalogs)) {
      for (const area of FINANCE_ACTIVITY_AREAS) {
        // eslint-disable-next-line security/detect-object-injection -- area is a FinanceAuditArea
        expect(catalog.activity.areas[area]).toBeTruthy();
      }
    }
  });
});
