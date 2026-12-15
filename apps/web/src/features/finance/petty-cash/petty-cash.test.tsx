import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { i18next } from "../../../lib/i18n/i18next";
import { expectNoA11yViolations } from "../../../lib/test/axe";
import { callTo, renderFinance } from "../test-utils";

import { statementExcelRows } from "./statement-excel";

import type { BoxStatement } from "./queries";

const BOX_ID = "33333333-3333-4333-8333-333333333333";
const BOX = {
  id: BOX_ID,
  name: "Front Office",
  gl_account: "Petty Cash - Front Office - STUD",
  custodian: { id: "44444444-4444-4444-8444-444444444444", display_name: "Huda Saleh" },
  currency: "JOD",
  currency_minor_unit: 3,
  float_limit: "250.000",
  is_active: true,
  balance: "164.250",
  last_count: null,
  created_at: "2026-12-01T00:00:00.000Z",
};

const STATEMENT: BoxStatement = {
  box_id: BOX_ID,
  name: "Front Office",
  gl_account: BOX.gl_account,
  currency: "JOD",
  currency_minor_unit: 3,
  from_date: "2026-12-01",
  to_date: "2026-12-15",
  opening_balance: "0.000",
  total_in: "200.000",
  total_out: "35.750",
  closing_balance: "164.250",
  rows: [
    {
      posting_date: "2026-12-14",
      voucher_type: "Journal Entry",
      voucher_no: "ACC-JV-2026-00006",
      description: "Top-up",
      money_in: "200.000",
      money_out: "0.000",
      balance: "200.000",
    },
    {
      posting_date: "2026-12-15",
      voucher_type: "Journal Entry",
      voucher_no: "ACC-JV-2026-00007",
      description: "Printer paper",
      money_in: "0.000",
      money_out: "35.750",
      balance: "164.250",
    },
  ],
};

const BANK = {
  id: "11111111-1111-4111-8111-111111111111",
  bank_name: "Arab Bank",
  account_name: "Current",
  currency: "JOD",
};

const getMock = mock((path: string) => {
  switch (path) {
    case "/api/finance/petty-cash/boxes":
      return Promise.resolve({ data: { boxes: [BOX] } });
    case "/api/finance/petty-cash/boxes/{boxId}":
      return Promise.resolve({ data: BOX });
    case "/api/finance/petty-cash/boxes/{boxId}/statement":
      return Promise.resolve({ data: STATEMENT });
    case "/api/finance/petty-cash/boxes/{boxId}/counts":
      return Promise.resolve({ data: { counts: [] } });
    case "/api/finance/bank-accounts":
      return Promise.resolve({ data: { bank_accounts: [BANK] } });
    case "/api/finance/expenses/accounts":
      return Promise.resolve({
        data: {
          company: "STUD",
          expense_accounts: [],
          paid_from_accounts: [
            { name: "Cash - STUD", account_name: "Cash", account_type: "Cash" },
            {
              name: BOX.gl_account,
              account_name: "Petty Cash - Front Office",
              account_type: "Cash",
            },
          ],
          default_paid_from_account: "Cash - STUD",
          suppliers: [],
        },
      });
    default:
      return Promise.resolve({ data: undefined });
  }
});
const postMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/finance/petty-cash/boxes/{boxId}/counts") {
    return Promise.resolve({ data: { id: "count-1" } });
  }
  if (path === "/api/finance/petty-cash/boxes/{boxId}/top-ups") {
    return Promise.resolve({ data: { journal_entry: "ACC-JV-1", box: BOX } });
  }
  return Promise.resolve({ data: undefined });
});
mock.module("../../../lib/api", () => ({
  api: { GET: getMock, POST: postMock, PATCH: mock() },
}));

afterEach(() => {
  cleanup();
  getMock.mockClear();
  postMock.mockClear();
});

const boxRoute = {
  path: `/portal/finance/petty-cash/${BOX_ID}`,
  routePath: "/portal/finance/petty-cash/:boxId",
};

describe("PettyCashPage", () => {
  test("lists each box with its balance and float", async () => {
    const { default: Page } = await import("./PettyCashPage");
    await renderFinance(<Page />);
    expect(await screen.findByRole("link", { name: "Front Office" })).toBeTruthy();
    expect(screen.getByText("164.250 JOD")).toBeTruthy();
    expect(screen.getByText("250.000 JOD")).toBeTruthy();
    expect(screen.getByText("Huda Saleh")).toBeTruthy();
  });
});

describe("PettyCashBoxPage", () => {
  test("shows the statement with opening and closing balances", async () => {
    const { default: Page } = await import("./PettyCashBoxPage");
    const { container } = await renderFinance(<Page />, boxRoute);
    expect(await screen.findByText("Printer paper")).toBeTruthy();
    await expectNoA11yViolations(container);
    expect(screen.getByText("Opening balance")).toBeTruthy();
    expect(screen.getByText("Totals and closing balance (JOD)")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Record an expense from this box →" }).getAttribute("href"),
    ).toBe(`/portal/finance/expenses/new?paid_from=${encodeURIComponent(BOX.gl_account)}`);
  });

  test("a short count needs a reason before it is saved", async () => {
    const { default: Page } = await import("./PettyCashBoxPage");
    await renderFinance(<Page />, boxRoute);
    fireEvent.click(await screen.findByRole("button", { name: "Count cash" }));
    const dialog = await screen.findByRole("dialog");

    fireEvent.change(within(dialog).getByLabelText(/^Counted/), { target: { value: "160" } });
    expect(within(dialog).getByText("Short by 4.250 JOD.")).toBeTruthy();
    const save = within(dialog).getByRole("button", { name: "Save count" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "Change given twice" },
    });
    fireEvent.click(save);
    await waitFor(() =>
      expect(
        callTo(postMock.mock.calls, "/api/finance/petty-cash/boxes/{boxId}/counts")?.body,
      ).toEqual({
        counted_amount: 160,
        count_date: undefined,
        reason: "Change given twice",
      }),
    );
  });

  test("a top-up is drawn from a bank account in the box's currency", async () => {
    const { default: Page } = await import("./PettyCashBoxPage");
    await renderFinance(<Page />, boxRoute);
    fireEvent.click(await screen.findByRole("button", { name: "Top up" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Room under the float limit: 85.750 JOD")).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText(/^Amount/), { target: { value: "50.5" } });
    await waitFor(() =>
      expect(
        (within(dialog).getByRole("button", { name: "Top up" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Top up" }));
    await waitFor(() =>
      expect(
        callTo(postMock.mock.calls, "/api/finance/petty-cash/boxes/{boxId}/top-ups")?.body,
      ).toEqual({
        bank_account_id: BANK.id,
        amount: 50.5,
        posting_date: undefined,
        reference: undefined,
        remarks: undefined,
      }),
    );
  });
});

describe("statementExcelRows", () => {
  test("headers, opening line, movements as numbers, then totals", () => {
    const rows = statementExcelRows(STATEMENT, i18next.t.bind(i18next));
    expect(rows[0]).toEqual(["Date", "Voucher", "Description", "Money in", "Money out", "Balance"]);
    expect(rows[1]).toEqual(["2026-12-01", "", "Opening balance", "", "", 0]);
    expect(rows[3]).toEqual([
      "2026-12-15",
      "ACC-JV-2026-00007",
      "Printer paper",
      "",
      35.75,
      164.25,
    ]);
    expect(rows.at(-1)).toEqual([
      "2026-12-15",
      "",
      "Totals and closing balance (JOD)",
      200,
      35.75,
      164.25,
    ]);
  });
});

describe("NewExpensePage from a petty cash box", () => {
  test("starts a paid-now expense from the box's ledger", async () => {
    const { default: Page } = await import("../expenses/NewExpensePage");
    await renderFinance(<Page />, {
      path: `/portal/finance/expenses/new?paid_from=${encodeURIComponent(BOX.gl_account)}`,
      routePath: "/portal/finance/expenses/new",
    });
    expect((await screen.findByRole("combobox", { name: "Document type" })).textContent).toContain(
      "Paid now (cash or bank)",
    );
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Paid from" }).textContent).toContain(
        "Petty Cash - Front Office",
      ),
    );
  });
});
