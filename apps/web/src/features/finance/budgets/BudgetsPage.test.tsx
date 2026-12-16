import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { renderFinance } from "../test-utils";

import type { Budget, BudgetList, BudgetOptions } from "./queries";

const year = { name: "2026", year_start_date: "2026-01-01", year_end_date: "2026-12-31" };
const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}-01`);

const options: BudgetOptions = {
  accounts: [
    {
      name: "Salaries - STUD",
      account_name: "Salaries",
      parent_account: "Indirect Expenses - STUD",
      root_type: "Expense",
    },
  ],
  currency: "JOD",
  currency_minor_unit: 3,
  current: "2026",
  fiscal_years: [year],
};

const budget: Budget = {
  id: "11111111-1111-4111-8111-111111111111",
  account: "Salaries - STUD",
  annual_amount_minor: 120_000_000,
  currency: "JOD",
  erpnext_budget_name: "BUDGET-2026-00001",
  fiscal_year: "2026",
  monthly_amounts_minor: months.map(() => 10_000_000),
  monthly_split: "equal",
  root_type: "Expense",
  updated_at: "2026-12-01T08:00:00Z",
  updated_by: "user-1",
};

const list: BudgetList = {
  budgets: [budget],
  currency: "JOD",
  currency_minor_unit: 3,
  fiscal_year: year,
  months,
};

const getMock = mock((path: string, _init?: unknown) =>
  Promise.resolve({ data: path === "/api/finance/budgets/options" ? options : list }),
);
const deleteMock = mock((_path: string, _init?: unknown) => Promise.resolve({ data: undefined }));

mock.module("../../../lib/api", () => ({ api: { GET: getMock, DELETE: deleteMock } }));

afterEach(() => {
  cleanup();
  getMock.mockClear();
  deleteMock.mockClear();
});

const render = async (roles = ["FINANCE"]) => {
  const Page = (await import("./BudgetsPage")).default;
  return renderFinance(<Page />, { roles, path: "/portal/finance/budgets" });
};

describe("BudgetsPage", () => {
  test("shows each budget by account name, with its yearly amount", async () => {
    await render();

    expect(await screen.findByText("Salaries")).toBeTruthy();
    expect(screen.getByText("120,000.000")).toBeTruthy();
    expect(screen.queryByText("BUDGET-2026-00001")).toBeNull();
  });

  test("removing a budget asks first, in danger red, then removes it", async () => {
    await render();

    const remove = await screen.findByRole("button", { name: "Remove the budget for Salaries" });
    expect(remove.className).toContain("sf-button--danger");
    fireEvent.click(remove);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Remove this budget?")).toBeTruthy();
    const confirm = within(dialog).getByRole("button", { name: "Remove budget" });
    expect(confirm.className).toContain("sf-button--danger");
    expect(deleteMock).not.toHaveBeenCalled();

    fireEvent.click(confirm);
    await waitFor(() =>
      expect(deleteMock.mock.calls[0]?.[1]).toEqual({
        params: { path: { budgetId: budget.id } },
      }),
    );
  });
});
