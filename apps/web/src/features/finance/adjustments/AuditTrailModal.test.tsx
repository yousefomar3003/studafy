import { cleanup, screen, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { renderFinance } from "../test-utils";

const REFUND_ID = "aaaaaaaa-0000-4000-8000-000000000001";

const entries = [
  // Newest first, as the API sends them.
  {
    id: "entry-2",
    actor_id: "user-2",
    actor_name: "Omar Khalil",
    actor_email: null,
    action: "update",
    target_table: "refund_requests",
    target_id: REFUND_ID,
    old_values: { payout_mode: "cash", updated_at: "2026-12-14T10:00:00Z" },
    new_values: { payout_mode: "bank_transfer", updated_at: "2026-12-15T09:00:00Z" },
    created_at: "2026-12-15T09:00:00Z",
  },
  {
    id: "entry-1",
    actor_id: null,
    actor_name: null,
    actor_email: null,
    action: "insert",
    target_table: "refund_requests",
    target_id: REFUND_ID,
    old_values: null,
    new_values: {
      id: REFUND_ID,
      school_id: "school-1",
      created_at: "2026-12-14T10:00:00Z",
      maker_id: "user-1",
      erpnext_invoice_id: "ACC-SINV-2026-00008",
      amount_minor: 25000,
      reason_code: "overpayment",
      status: "pending_approval",
    },
    created_at: "2026-12-14T10:00:00Z",
  },
];

const getMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/audit/logs") {
    return Promise.resolve<unknown>({
      data: { items: entries, school_currency: { code: "JOD", minor_unit: 3 } },
    });
  }
  return Promise.resolve<unknown>({ data: undefined });
});

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: getMock } }));

const loadModal = async () => (await import("./AuditTrailModal")).AuditTrailModal;

afterEach(() => {
  cleanup();
  getMock.mockClear();
});

async function openTrail() {
  const AuditTrailModal = await loadModal();
  await renderFinance(
    <AuditTrailModal
      target={{
        targetTable: "refund_requests",
        targetId: REFUND_ID,
        createdAt: "2026-12-14T10:00:00Z",
      }}
      onClose={() => undefined}
    />,
  );
  const dialog = await screen.findByRole("dialog", { name: "History" });
  await within(dialog).findByText(/Requested a refund/);
  return dialog;
}

describe("AuditTrailModal", () => {
  test("reads like the finance activity log: sentences, field names and money in words", async () => {
    const dialog = await openTrail();
    const [first, second] = within(dialog).getAllByRole("listitem");

    // Oldest first; the system's own step is "Automatic", as in the activity log.
    expect(first!.textContent).toContain("Requested a refund by Automatic");
    expect(within(first!).getByText("Amount").nextElementSibling?.textContent).toBe("25.000 JOD");
    expect(within(first!).getByText("Reason").nextElementSibling?.textContent).toBe("Overpayment");

    expect(second!.textContent).toContain("Updated a refund by Omar Khalil");
    expect(within(second!).getByText("Refund paid by").nextElementSibling?.textContent).toBe(
      "Cash → Bank transfer",
    );
  });

  test("leaves out ids, the accounting system's references and the row's own timestamps", async () => {
    const dialog = await openTrail();
    const text = dialog.textContent ?? "";

    for (const raw of [
      "school_id",
      "maker_id",
      "erpnext_invoice_id",
      "updated_at",
      "amount_minor",
      REFUND_ID,
      "ACC-SINV-2026-00008",
      "pending_approval",
      "bank_transfer",
    ]) {
      expect(text).not.toContain(raw);
    }
    expect(dialog.querySelector("code")).toBeNull();
  });
});
