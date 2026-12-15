import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider, createSessionStore } from "../../../lib/auth";

import type { SessionTokens } from "../../../lib/auth";
import type { ComponentType } from "react";

const FISCAL_YEARS = {
  fiscal_years: [{ name: "2026", year_start_date: "2026-01-01", year_end_date: "2026-12-31" }],
  current: "2026",
  today: "2026-12-15",
};

const TRIAL_BALANCE = {
  statement: "trial_balance",
  report_name: "Trial Balance",
  company: "Studafy School",
  school_name: "Studafy School",
  from_date: "2026-01-01",
  to_date: "2026-12-31",
  fiscal_year: "2026",
  periodicity: null,
  currency: "JOD",
  currency_minor_unit: 3,
  columns: [
    { key: "debit", label: "Debit" },
    { key: "credit", label: "Credit" },
  ],
  rows: [
    {
      id: "r0",
      label: "Application of Funds (Assets)",
      account: "Application of Funds (Assets) - STUD",
      parent_id: null,
      indent: 0,
      is_group: true,
      kind: "account",
      values: { debit: 125500, credit: 0 },
    },
    {
      id: "r1",
      label: "Cash",
      account: "Cash - STUD",
      parent_id: "r0",
      indent: 1,
      is_group: false,
      kind: "account",
      values: { debit: 125500, credit: 0 },
    },
    {
      id: "r2",
      label: "Total",
      account: null,
      parent_id: null,
      indent: 0,
      is_group: false,
      kind: "total",
      values: { debit: 125500, credit: 125500 },
    },
  ],
  checks: {
    balanced: true,
    difference_minor: 0,
    items: [
      { key: "debit", amount_minor: 125500 },
      { key: "credit", amount_minor: 125500 },
    ],
  },
  messages: [],
};

const getMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/finance/fiscal-years") return Promise.resolve({ data: FISCAL_YEARS });
  if (path === "/api/academics/years") {
    return Promise.resolve({ data: { academic_years: [], total: 0 } });
  }
  if (path === "/api/finance/reports/statements/{statement}") {
    return Promise.resolve({ data: TRIAL_BALANCE });
  }
  return Promise.resolve({ data: undefined });
});

mock.module("../../../lib/api", () => ({ api: { GET: getMock } }));

const loadPanel = async (): Promise<ComponentType<{ kind: "trial_balance" }>> =>
  (await import("./FinancialStatementPanel")).default;

function fakeJwt(payload: unknown): string {
  const segment = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${segment({ alg: "RS256" })}.${segment(payload)}.signature`;
}

/** `ORG_ADMIN` holds `report:viewFinancial` and `report:export` (the Excel button checks it). */
async function renderPanel(Panel: ComponentType<{ kind: "trial_balance" }>) {
  const store = createSessionStore({
    refreshClient: {
      refresh: async (): Promise<SessionTokens> => ({
        accessToken: fakeJwt({ roles: ["ORG_ADMIN"], sub: "user-current" }),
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
        <ToastProvider>
          <MemoryRouter>
            <Panel kind="trial_balance" />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

afterEach(() => {
  cleanup();
  getMock.mockClear();
});

describe("FinancialStatementPanel", () => {
  test("runs the current fiscal year, shows the tie-out and folds a group", async () => {
    await renderPanel(await loadPanel());

    expect(screen.getByText("Choose a period, then run the statement.")).toBeTruthy();

    const run = screen.getByRole("button", { name: "Run report" }) as HTMLButtonElement;
    await waitFor(() => expect(run.disabled).toBe(false));
    fireEvent.click(run);

    expect(await screen.findByText("Ties out: total debits equal total credits.")).toBeTruthy();

    const call = getMock.mock.calls.find(
      ([path]) => path === "/api/finance/reports/statements/{statement}",
    ) as [string, { params: { path: unknown; query: unknown } }];
    expect(call[1].params.path).toEqual({ statement: "trial_balance" });
    expect(call[1].params.query).toEqual({
      from_date: "2026-01-01",
      to_date: "2026-12-31",
      periodicity: undefined,
    });

    expect(screen.getByText("Cash")).toBeTruthy();
    const group = screen.getByRole("button", { name: /Application of Funds \(Assets\)/ });
    expect(group.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(group);

    expect(group.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Cash")).toBeNull();
  });
});
