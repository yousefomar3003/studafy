import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { expectNoA11yViolations } from "../../../lib/test/axe";
import { callTo, renderFinance } from "../test-utils";

const MAPPING = {
  header_row: 1,
  date: "Date",
  description: "Details",
  reference: "Ref",
  debit: "Debit",
  credit: "Credit",
  amount: null,
  balance: "Balance",
  date_order: "DMY",
  decimal_separator: ".",
};

const ACCOUNT = {
  id: "11111111-1111-4111-8111-111111111111",
  bank_name: "Arab Bank",
  account_name: "Current",
  iban: "JO94CBJO0010000000000131000302",
  account_number: null,
  currency: "JOD",
  currency_minor_unit: 3,
  gl_account: "Arab Bank - Current - STUD",
  erpnext_bank_account: "Current - Arab Bank",
  statement_mapping: MAPPING as typeof MAPPING | null,
  last_import: { imported_at: "2026-12-15", last_date: "2026-12-14", closing_balance: "297.500" },
  created_at: "2026-12-01T00:00:00.000Z",
};

const PREVIEW = {
  header_row: 1,
  lines: [
    {
      row: 2,
      date: "2026-12-14",
      description: "CHQ DEP",
      reference: "1001",
      deposit: "300.000",
      withdrawal: "0.000",
      balance: "300.000",
      duplicate: false,
    },
  ],
  errors: [],
  line_count: 1,
  new_count: 1,
  duplicate_count: 0,
  skipped_rows: 0,
  first_date: "2026-12-14",
  last_date: "2026-12-14",
  closing_balance: "300.000",
  total_deposits: "300.000",
  total_withdrawals: "0.000",
};

const RECONCILIATION = {
  bank_account_id: ACCOUNT.id,
  gl_account: ACCOUNT.gl_account,
  currency: "JOD",
  currency_minor_unit: 3,
  from_date: null,
  to_date: "2026-12-15",
  statement_lines: [
    {
      bank_transaction: "BTN-1",
      date: "2026-12-14",
      description: "CHQ DEP",
      reference: "WSC-1001",
      deposit: "300.000",
      withdrawal: "0.000",
      unallocated: "300.000",
    },
    {
      bank_transaction: "BTN-2",
      date: "2026-12-15",
      description: "TRANSFER",
      reference: null,
      deposit: "450.000",
      withdrawal: "0.000",
      unallocated: "450.000",
    },
  ],
  book_entries: [
    {
      doctype: "Payment Entry",
      name: "PAY-11",
      posting_date: "2026-12-13",
      reference_no: "WSC-1001",
      reference_date: "2026-12-13",
      party: "Family A",
      deposit: "300.000",
      withdrawal: "0.000",
    },
    {
      doctype: "Payment Entry",
      name: "PAY-13",
      posting_date: "2026-12-15",
      reference_no: null,
      reference_date: null,
      party: "Family B",
      deposit: "200.000",
      withdrawal: "0.000",
    },
    {
      doctype: "Payment Entry",
      name: "PAY-14",
      posting_date: "2026-12-15",
      reference_no: null,
      reference_date: null,
      party: "Family C",
      deposit: "250.000",
      withdrawal: "0.000",
    },
  ],
  suggestions: [
    {
      bank_transaction: "BTN-1",
      kind: "single",
      score: 95,
      reasons: ["amount", "date", "reference"],
      vouchers: [{ payment_doctype: "Payment Entry", payment_name: "PAY-11", amount: "300.000" }],
    },
  ],
  summary: {
    book_balance: "1050.000",
    uncleared_deposits: "750.000",
    uncleared_withdrawals: "0.000",
    expected_statement_balance: "300.000",
    statement_balance: "750.000",
    statement_balance_date: "2026-12-15",
    difference: "450.000",
    unmatched_line_count: 2,
  },
};

let account = { ...ACCOUNT };

const getMock = mock((path: string) => {
  if (path === "/api/finance/bank-accounts") {
    return Promise.resolve({ data: { bank_accounts: [account] } });
  }
  if (path === "/api/finance/bank-accounts/{bankAccountId}/reconciliation") {
    return Promise.resolve({ data: RECONCILIATION });
  }
  if (path === "/api/finance/bank-accounts/ledgers") {
    return Promise.resolve({ data: { company: "STUD", currency: "JOD", ledgers: [] } });
  }
  return Promise.resolve({ data: undefined });
});
const postMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/finance/bank-accounts/{bankAccountId}/statement-imports/preview") {
    return Promise.resolve({ data: PREVIEW });
  }
  if (path === "/api/finance/bank-accounts/{bankAccountId}/statement-imports") {
    return Promise.resolve({
      data: {
        import_id: "22222222-2222-4222-8222-222222222222",
        line_count: 1,
        created_count: 1,
        duplicate_count: 0,
        first_date: "2026-12-14",
        last_date: "2026-12-14",
        closing_balance: "300.000",
      },
    });
  }
  if (path === "/api/finance/bank-accounts/{bankAccountId}/reconciliation/matches") {
    return Promise.resolve({ data: { results: [{ bank_transaction: "BTN-1" }] } });
  }
  return Promise.resolve({ data: undefined });
});
mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: postMock, PUT: mock() } }));

afterEach(() => {
  cleanup();
  getMock.mockClear();
  postMock.mockClear();
  account = { ...ACCOUNT };
});

const STATEMENT_CSV = [
  "Date,Details,Ref,Debit,Credit,Balance",
  "14/12/2026,CHQ DEP,1001,,300.000,300.000",
].join("\n");

function chooseFile(contents: string) {
  const input = screen.getByLabelText("Statement file");
  fireEvent.change(input, {
    target: { files: [new File([contents], "december.csv", { type: "text/csv" })] },
  });
}

describe("BankAccountsPage", () => {
  test("lists the accounts with their import and reconcile links", async () => {
    const { default: Page } = await import("./BankAccountsPage");
    await renderFinance(<Page />);
    expect(await screen.findByText("Arab Bank")).toBeTruthy();
    expect(screen.getByText("To 2026-12-14 · balance 297.500 JOD")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Import statement" }).getAttribute("href")).toBe(
      `/portal/finance/banking/${ACCOUNT.id}/import`,
    );
    expect(screen.getByRole("link", { name: "Reconcile" }).getAttribute("href")).toBe(
      `/portal/finance/banking/${ACCOUNT.id}/reconcile`,
    );
  });
});

describe("StatementImportPage", () => {
  const route = {
    path: `/portal/finance/banking/${ACCOUNT.id}/import`,
    routePath: "/portal/finance/banking/:bankAccountId/import",
  };

  test("a saved mapping previews at once and the import sends it", async () => {
    const { default: Page } = await import("./StatementImportPage");
    await renderFinance(<Page />, route);
    await screen.findByText(/Statement for Arab Bank/);
    chooseFile(STATEMENT_CSV);

    expect(await screen.findByRole("button", { name: "Import new lines (1)" })).toBeTruthy();
    const preview = callTo(
      postMock.mock.calls,
      "/api/finance/bank-accounts/{bankAccountId}/statement-imports/preview",
    );
    expect(preview?.params?.path).toEqual({ bankAccountId: ACCOUNT.id });
    expect(preview?.body).toEqual({
      file_name: "december.csv",
      rows: [
        ["Date", "Details", "Ref", "Debit", "Credit", "Balance"],
        ["14/12/2026", "CHQ DEP", "1001", "", "300.000", "300.000"],
      ],
      mapping: MAPPING,
    });

    fireEvent.click(screen.getByRole("button", { name: "Import new lines (1)" }));
    expect(await screen.findByText("Imported 1 new lines. 0 were already there.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Reconcile now →" })).toBeTruthy();
  });

  test("without a saved mapping the columns are guessed and the officer previews", async () => {
    account = { ...ACCOUNT, statement_mapping: null };
    const { default: Page } = await import("./StatementImportPage");
    await renderFinance(<Page />, route);
    await screen.findByText(/Statement for Arab Bank/);
    chooseFile(STATEMENT_CSV);

    const previewButton = await screen.findByRole("button", { name: "Preview" });
    expect(postMock).not.toHaveBeenCalled();
    fireEvent.click(previewButton);
    await screen.findByRole("button", { name: "Import new lines (1)" });
    const body = callTo(
      postMock.mock.calls,
      "/api/finance/bank-accounts/{bankAccountId}/statement-imports/preview",
    )?.body as { mapping: typeof MAPPING };
    expect(body.mapping).toEqual({ ...MAPPING, reference: "Ref" });
  });
});

describe("ReconciliationPage", () => {
  const route = {
    path: `/portal/finance/banking/${ACCOUNT.id}/reconcile`,
    routePath: "/portal/finance/banking/:bankAccountId/reconcile",
  };

  test("shows the difference and confirms the suggested matches", async () => {
    const { default: Page } = await import("./ReconciliationPage");
    await renderFinance(<Page />, route);
    expect(await screen.findByText("450.000 JOD")).toBeTruthy();
    expect(screen.getByText("Same amount · Close date · Same reference")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Confirm selected (1)" }));
    await waitFor(() =>
      expect(
        callTo(
          postMock.mock.calls,
          "/api/finance/bank-accounts/{bankAccountId}/reconciliation/matches",
        )?.body,
      ).toEqual({
        matches: [
          {
            bank_transaction: "BTN-1",
            vouchers: [{ payment_doctype: "Payment Entry", payment_name: "PAY-11" }],
          },
        ],
      }),
    );
  });

  test("an unticked suggestion is left out", async () => {
    const { default: Page } = await import("./ReconciliationPage");
    await renderFinance(<Page />, route);
    fireEvent.click(await screen.findByRole("checkbox", { name: /Include 2026-12-14 CHQ DEP/ }));
    expect(
      (screen.getByRole("button", { name: "Confirm selected (0)" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  test("a line is matched by hand to several payments", async () => {
    const { default: Page } = await import("./ReconciliationPage");
    await renderFinance(<Page />, route);
    const row = (await screen.findByText("TRANSFER")).closest("tr")!;
    fireEvent.click(within(row).getByRole("button", { name: "Match…" }));

    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /PAY-13/ }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /PAY-14/ }));
    expect(within(dialog).getByText("Selected 450.000 JOD of 450.000 JOD.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm match" }));

    await waitFor(() =>
      expect(
        callTo(
          postMock.mock.calls,
          "/api/finance/bank-accounts/{bankAccountId}/reconciliation/matches",
        )?.body,
      ).toEqual({
        matches: [
          {
            bank_transaction: "BTN-2",
            vouchers: [
              { payment_doctype: "Payment Entry", payment_name: "PAY-13" },
              { payment_doctype: "Payment Entry", payment_name: "PAY-14" },
            ],
          },
        ],
      }),
    );
  });
});

describe("accessibility", () => {
  test("the reconciliation screen and the import preview have no axe violations", async () => {
    const { default: Reconcile } = await import("./ReconciliationPage");
    const reconcile = await renderFinance(<Reconcile />, {
      path: `/portal/finance/banking/${ACCOUNT.id}/reconcile`,
      routePath: "/portal/finance/banking/:bankAccountId/reconcile",
    });
    await screen.findByText("450.000 JOD");
    await expectNoA11yViolations(reconcile.container);
    cleanup();

    const { default: Import } = await import("./StatementImportPage");
    const importPage = await renderFinance(<Import />, {
      path: `/portal/finance/banking/${ACCOUNT.id}/import`,
      routePath: "/portal/finance/banking/:bankAccountId/import",
    });
    await screen.findByText(/Statement for Arab Bank/);
    chooseFile(STATEMENT_CSV);
    await screen.findByRole("button", { name: "Import new lines (1)" });
    await expectNoA11yViolations(importPage.container);
  });
});
