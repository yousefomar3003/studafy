import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { callTo, renderFinance } from "../test-utils";

const STATE = {
  company: "Studafy School",
  currency: "JOD",
  currency_minor_unit: 3,
  accounts: [
    { name: "Cash - SS", account_name: "Cash", account_type: "Cash", root_type: "Asset" },
    { name: "Capital - SS", account_name: "Capital", account_type: null, root_type: "Equity" },
  ],
  entry: null,
  history: [],
};

const getMock = mock((_path: string, _init?: unknown) => Promise.resolve({ data: STATE }));
const postMock = mock((_path: string, _init?: unknown) =>
  Promise.resolve({ data: { id: "e1", status: "posted", lines: [] } }),
);

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: postMock } }));

afterEach(() => {
  cleanup();
  getMock.mockClear();
  postMock.mockClear();
});

const load = async () => (await import("./LedgerOpeningPanel")).LedgerOpeningPanel;

async function pick(label: string, option: string) {
  fireEvent.click(screen.getByRole("combobox", { name: label }));
  fireEvent.click(await screen.findByRole("option", { name: new RegExp(option) }));
}

describe("LedgerOpeningPanel", () => {
  test("shows the difference live and posts only a balanced entry", async () => {
    const Panel = await load();
    await renderFinance(<Panel />, { roles: ["FINANCE"] });

    await screen.findByText("Ledger opening balances");
    await pick("Account 1", "Cash - SS");
    await pick("Account 2", "Capital - SS");
    const debits = screen.getAllByLabelText("Debit");
    const credits = screen.getAllByLabelText("Credit");
    fireEvent.change(debits[0]!, { target: { value: "1500.250" } });
    fireEvent.change(credits[1]!, { target: { value: "1500" } });

    expect(screen.getByText("0.250 JOD")).toBeTruthy();
    expect(screen.getByText(/Debits are higher than credits/)).toBeTruthy();
    const post = screen.getByRole("button", { name: "Post opening entry" });
    expect(post.matches(":disabled")).toBe(true);

    fireEvent.change(credits[1]!, { target: { value: "1500.25" } });
    expect(screen.getByText("0.000 JOD")).toBeTruthy();
    fireEvent.click(post);

    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    expect(
      (callTo(postMock.mock.calls, "/api/finance/opening-balances/ledger") as { body: unknown })
        .body,
    ).toEqual({
      posting_date: undefined,
      remark: null,
      lines: [
        { account: "Cash - SS", debit: 1500.25, credit: 0 },
        { account: "Capital - SS", debit: 0, credit: 1500.25 },
      ],
    });
  });
});
