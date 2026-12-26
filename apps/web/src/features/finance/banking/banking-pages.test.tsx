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
  disabled: false,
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
  matched_lines: [
    {
      bank_transaction: "BTN-0",
      date: "2026-12-10",
      description: "CHQ DEP 0999",
      reference: "0999",
      deposit: "120.000",
      withdrawal: "0.000",
      allocated: "120.000",
      unallocated: "0.000",
      vouchers: [{ payment_doctype: "Payment Entry", payment_name: "PAY-9", allocated: "120.000" }],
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

const SAVINGS = {
  ...ACCOUNT,
  id: "33333333-3333-4333-8333-333333333333",
  account_name: "Savings",
  gl_account: "Arab Bank - Savings - STUD",
  erpnext_bank_account: "Savings - Arab Bank",
  last_import: null,
};

let account = { ...ACCOUNT };
let accounts:
  | (Omit<typeof ACCOUNT, "last_import"> & {
      last_import: (typeof ACCOUNT)["last_import"] | null;
    })[]
  | null = null;

const LEDGERS = {
  company: "STUD",
  currency: "JOD",
  payment_mode_ledger: "Bank - STUD",
  ledgers: [
    {
      name: "Bank - STUD",
      account_name: "Bank",
      account_currency: "JOD",
      erpnext_bank_account: null,
      in_use: false,
    },
  ],
};

const PAYMENT_MODES = {
  company: "STUD",
  modes: [
    { mode_of_payment: "Cheque", default_account: ACCOUNT.gl_account, bank_account_id: ACCOUNT.id },
    {
      mode_of_payment: "Wire Transfer",
      default_account: ACCOUNT.gl_account,
      bank_account_id: ACCOUNT.id,
    },
  ],
};

const getMock = mock((path: string) => {
  if (path === "/api/finance/bank-accounts") {
    return Promise.resolve({ data: { bank_accounts: accounts ?? [account] } });
  }
  if (path === "/api/finance/bank-accounts/payment-modes") {
    return Promise.resolve({ data: PAYMENT_MODES });
  }
  if (path === "/api/finance/bank-accounts/{bankAccountId}/reconciliation") {
    return Promise.resolve({ data: RECONCILIATION });
  }
  if (path === "/api/finance/bank-accounts/ledgers") {
    return Promise.resolve({ data: LEDGERS });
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
  if (path === "/api/finance/bank-accounts") {
    return Promise.resolve({ data: { ...ACCOUNT, gl_account: "Bank - STUD" } });
  }
  if (path === "/api/finance/bank-accounts/{bankAccountId}/reconciliation/unmatch") {
    return Promise.resolve({
      data: {
        bank_transaction: "BTN-0",
        status: "Unreconciled",
        allocated: "0.000",
        unallocated: "120.000",
        released: [
          { payment_doctype: "Payment Entry", payment_name: "PAY-9", clearance_date: null },
        ],
      },
    });
  }
  return Promise.resolve({ data: undefined });
});
const putMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/finance/bank-accounts/payment-modes") {
    return Promise.resolve({ data: PAYMENT_MODES });
  }
  return Promise.resolve({ data: undefined });
});
const patchMock = mock((path: string, init?: unknown) => {
  if (path === "/api/finance/bank-accounts/{bankAccountId}") {
    const body = (init as { body: Record<string, unknown> }).body;
    return Promise.resolve({ data: { ...ACCOUNT, ...body } });
  }
  return Promise.resolve({ data: undefined });
});
mock.module("../../../lib/api", () => ({
  api: { GET: getMock, POST: postMock, PUT: putMock, PATCH: patchMock },
}));

afterEach(() => {
  cleanup();
  getMock.mockClear();
  postMock.mockClear();
  putMock.mockClear();
  patchMock.mockClear();
  account = { ...ACCOUNT };
  accounts = null;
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

  async function openAddForm() {
    const { default: Page } = await import("./BankAccountsPage");
    await renderFinance(<Page />);
    fireEvent.click(await screen.findByRole("button", { name: "Add bank account" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Bank", { exact: false, selector: "input" }), {
      target: { value: "Arab Bank" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Account name/), {
      target: { value: "Fees" },
    });
    return dialog;
  }

  test("a school's first account is offered the ledger fee payments are deposited into", async () => {
    accounts = [];
    const dialog = await openAddForm();
    expect(
      await within(dialog).findByText(
        "Fee payments by transfer, cheque and card are recorded here.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("combobox", { name: "Ledger" }).textContent).toContain(
      "Bank - STUD · fee payments",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Add account" }));
    await waitFor(() =>
      expect(callTo(postMock.mock.calls, "/api/finance/bank-accounts")?.body).toMatchObject({
        bank_name: "Arab Bank",
        account_name: "Fees",
        gl_account: "Bank - STUD",
      }),
    );
  });

  test("a further account gets a new ledger unless the officer picks one", async () => {
    const dialog = await openAddForm();
    await within(dialog).findByText(/A new ledger keeps this account apart/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Add account" }));
    await waitFor(() =>
      expect(callTo(postMock.mock.calls, "/api/finance/bank-accounts")?.body).toEqual({
        bank_name: "Arab Bank",
        account_name: "Fees",
      }),
    );
  });

  test("a bank payment mode is pointed at another of the school's accounts", async () => {
    accounts = [ACCOUNT, SAVINGS];
    const { default: Page } = await import("./BankAccountsPage");
    const page = await renderFinance(<Page />);
    await screen.findByRole("combobox", { name: "Bank transfer" });
    await expectNoA11yViolations(page.container);
    fireEvent.click(screen.getByRole("combobox", { name: "Bank transfer" }));
    fireEvent.click(screen.getByRole("option", { name: "Arab Bank · Savings" }));
    await waitFor(() =>
      expect(callTo(putMock.mock.calls, "/api/finance/bank-accounts/payment-modes")?.body).toEqual({
        mode_of_payment: "Wire Transfer",
        bank_account_id: SAVINGS.id,
      }),
    );
  });
});

describe("BankAccountsPage edit and disable", () => {
  test("only the changed details are sent", async () => {
    const { default: Page } = await import("./BankAccountsPage");
    await renderFinance(<Page />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Arab Bank · Current" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit bank account" });
    const accountName = within(dialog).getByLabelText(/^Account name/);
    expect((accountName as HTMLInputElement).value).toBe("Current");
    fireEvent.change(accountName, { target: { value: "Main" } });
    fireEvent.change(within(dialog).getByLabelText(/^Account number/), {
      target: { value: "0012345" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(callTo(patchMock.mock.calls, "/api/finance/bank-accounts/{bankAccountId}")).toEqual({
        params: { path: { bankAccountId: ACCOUNT.id } },
        body: { account_name: "Main", account_number: "0012345" },
      }),
    );
    expect(await screen.findByText("Bank account saved")).toBeTruthy();
  });

  test("disabling asks first, in danger red", async () => {
    const { default: Page } = await import("./BankAccountsPage");
    await renderFinance(<Page />);
    fireEvent.click(await screen.findByRole("button", { name: "Disable Arab Bank · Current" }));
    const dialog = await screen.findByRole("dialog", { name: "Disable this bank account?" });
    expect(patchMock).not.toHaveBeenCalled();
    const confirm = within(dialog).getByRole("button", { name: "Disable account" });
    expect(confirm.className).toContain("sf-button--danger");
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(
        callTo(patchMock.mock.calls, "/api/finance/bank-accounts/{bankAccountId}")?.body,
      ).toEqual({ disabled: true }),
    );
    expect(await screen.findByText("Bank account disabled")).toBeTruthy();
  });

  test("a disabled account is marked, offers no import or mode of payment, and can be enabled", async () => {
    accounts = [ACCOUNT, { ...SAVINGS, disabled: true }];
    const { default: Page } = await import("./BankAccountsPage");
    await renderFinance(<Page />);
    expect(await screen.findByText("Disabled")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Import statement" })).toHaveLength(1);
    expect(screen.getAllByRole("link", { name: "Reconcile" })).toHaveLength(2);

    fireEvent.click(await screen.findByRole("combobox", { name: "Bank transfer" }));
    expect(screen.queryByRole("option", { name: "Arab Bank · Savings" })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    fireEvent.click(screen.getByRole("button", { name: "Enable Arab Bank · Savings" }));
    await waitFor(() =>
      expect(callTo(patchMock.mock.calls, "/api/finance/bank-accounts/{bankAccountId}")).toEqual({
        params: { path: { bankAccountId: SAVINGS.id } },
        body: { disabled: false },
      }),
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
    expect(screen.getByRole("link", { name: "Reconcile now" })).toBeTruthy();
  });

  test("a disabled account cannot take a statement", async () => {
    account = { ...ACCOUNT, disabled: true };
    const { default: Page } = await import("./StatementImportPage");
    await renderFinance(<Page />, route);
    expect(
      await screen.findByText(
        "This bank account is disabled. Enable it on the bank accounts page to import a statement.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Statement file")).toBeNull();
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

describe("ReconciliationPage undo", () => {
  test("a confirmed match is undone after confirming", async () => {
    const { default: Page } = await import("./ReconciliationPage");
    await renderFinance(<Page />, {
      path: `/portal/finance/banking/${ACCOUNT.id}/reconcile`,
      routePath: "/portal/finance/banking/:bankAccountId/reconcile",
    });
    const row = (await screen.findByText("CHQ DEP 0999")).closest("tr")!;
    expect(within(row).getByText("PAY-9")).toBeTruthy();
    const undo = within(row).getByRole("button", { name: "Undo match" });
    // Undoing is destructive: drawn in the danger style, on the row and in the confirm dialog.
    expect(undo.className).toContain("sf-button--danger");
    fireEvent.click(undo);

    const dialog = await screen.findByRole("dialog", { name: "Undo this match?" });
    expect(postMock).not.toHaveBeenCalled();
    const confirm = within(dialog).getByRole("button", { name: "Undo match" });
    expect(confirm.className).toContain("sf-button--danger");
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(
        callTo(
          postMock.mock.calls,
          "/api/finance/bank-accounts/{bankAccountId}/reconciliation/unmatch",
        ),
      ).toEqual({
        params: { path: { bankAccountId: ACCOUNT.id } },
        body: { bank_transaction: "BTN-0" },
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
