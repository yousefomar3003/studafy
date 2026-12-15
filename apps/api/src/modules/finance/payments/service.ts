/**
 * The payment forwarder (ST-121).
 *
 * One endpoint, one job: put a payment into ERPNext exactly once. Everything interesting here is
 * about that "exactly once", because the failure it prevents is charging a parent twice.
 *
 * ## Why three transactions and not one
 *
 * The obvious implementation — open a transaction, check the idempotency key, POST to ERPNext, write
 * the cache row, commit — is wrong in a way that is easy to miss. If the process dies after ERPNext
 * commits its `Payment Entry` but before our transaction commits, the reservation rolls back with
 * everything else. The next retry finds no reservation, posts again, and ERPNext now holds two
 * payments. A guard that vanishes alongside the thing it was guarding is not a guard.
 *
 * So the reservation is committed *before* the call goes out, and filled in *after* it returns:
 *
 *   Phase 1  reserve   (committed)  INSERT the key, or answer from the existing row
 *   Phase 2  forward   (no tx)      POST to ERPNext
 *   Phase 3  record    (committed)  fill in the entry id, project the cache row, audit
 *
 * A crash between phases 2 and 3 leaves a reserved row with a NULL `erpnext_payment_entry_id`. That
 * state means "we do not know whether ERPNext wrote this", and the only safe answer to a retry is to
 * refuse it (409 `PAYMENT_IN_PROGRESS`) rather than post again. An operator reconciles from
 * `idx_payment_cache_status`; the alternative is a silent double charge.
 *
 * ## What is not here
 *
 * No balance check, no overpayment rule, no allocation across invoices, no rounding policy. ERPNext
 * owns all of it — see `docs/modules/finance-payments-guide.md`. The document is submitted
 * (`docstatus: 1`) rather than left as a draft precisely so ERPNext's own validation runs and its
 * refusal reaches the caller; a draft would be accepted silently and settle nothing.
 */

import { createHash } from "node:crypto";

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { withTenantTx } from "../../../db/tenant-tx";
import { schoolToday } from "../../../lib/school-today";
import { likeContains } from "../../../lib/sql/like";
import { emitAuditLog } from "../../../middleware/auditEmitter";
import { formatMinorUnits, getCurrencyByCode, toMinorUnits } from "../currency";
import { erpNextDefinitelyDidNotWrite, translateErpNextError } from "../erpnext-errors";
import { upsertMapping } from "../id-mappings/service";
import { receiptUrlFor } from "../receipts/url";

import type { ErpNextPaymentEntry, PaymentStatus } from "./projection";
import type { Database } from "../../../db/client";
import type { TenantContext } from "../../../db/tenant-tx";
import type { TenantErpNext, TenantErpNextFactory } from "../client/tenant-client";
import type { JSONValue, TransactionSql } from "postgres";

const PAYMENT_ENTRY_RESOURCE = "/api/resource/Payment%20Entry";
const SALES_INVOICE_RESOURCE = "/api/resource/Sales%20Invoice";
export const BANK_CASH_ACCOUNT_METHOD =
  "/api/method/erpnext.accounts.doctype.sales_invoice.sales_invoice.get_bank_cash_account";

export type PaymentMode = "cash" | "bank_transfer" | "card_external" | "cheque";

/**
 * Our modes to ERPNext `Mode of Payment` document names.
 *
 * These are the names ERPNext's own setup wizard creates, and ERPNext resolves the deposit account
 * from the Mode of Payment's per-company default — which is why the payload below sends the mode and
 * *not* an account. A school that renames these documents in ERPNext breaks the mapping, and the
 * resulting "Mode of Payment not found" comes back from ERPNext unchanged rather than being guessed
 * around here.
 */
export const PAYMENT_MODE_MAP: Record<PaymentMode, string> = {
  cash: "Cash",
  bank_transfer: "Wire Transfer",
  card_external: "Credit Card",
  cheque: "Cheque",
};

export interface CreatePaymentParams {
  student_id: string;
  invoice_id: string;
  amount: number;
  payment_mode: PaymentMode;
  currency: string;
  reference_no?: string;
  reference_date?: string;
  /** The bank a cheque is drawn on. Kept locally: ERPNext's Payment Entry has no field for it. */
  drawee_bank?: string;
  posting_date?: string;
  remarks?: string;
}

export interface PaymentRow {
  id: string;
  school_id: string;
  student_id: string;
  erpnext_payment_entry_id: string | null;
  erpnext_invoice_id: string | null;
  amount: string;
  amount_minor: number;
  currency: string;
  currency_minor_unit: number;
  payment_mode: PaymentMode | null;
  status: PaymentStatus;
  erpnext_status: string;
  reference_no: string | null;
  reference_date: string | null;
  drawee_bank: string | null;
  recorded_by: string | null;
  receipt_url: string | null;
  payment_date: string;
  confirmed_at: string | null;
  last_synced_at: string;
}

export interface ListPaymentsParams {
  student_id?: string;
  invoice_id?: string;
  status?: PaymentStatus;
  payment_mode?: PaymentMode;
  recorded_by?: string;
  date_from?: string;
  date_to?: string;
  search?: string;
  limit: number;
  offset: number;
}

export interface PaymentTotal {
  currency: string;
  amount: string;
  amount_minor: number;
  count: number;
}

const CACHE_COLUMNS = `
  pc.id,
  pc.school_id,
  pc.student_id,
  pc.erpnext_docname AS erpnext_payment_entry_id,
  pc.erpnext_invoice_id,
  pc.amount_minor,
  pc.payment_mode,
  pc.status,
  pc.erpnext_status,
  pc.reference_no,
  pc.reference_date::text AS reference_date,
  pc.drawee_bank,
  pc.recorded_by,
  pc.receipt_url,
  pc.payment_date::text AS payment_date,
  pc.confirmed_at,
  pc.last_synced_at,
  c.code AS currency,
  c.minor_unit AS currency_minor_unit
`;

function parseCacheRow(row: Record<string, unknown>): PaymentRow {
  const minorUnit = row.currency_minor_unit as number;
  const minor = BigInt(row.amount_minor as string | number);
  const confirmedAt = row.confirmed_at as Date | null;

  return {
    id: row.id as string,
    school_id: row.school_id as string,
    student_id: row.student_id as string,
    erpnext_payment_entry_id: row.erpnext_payment_entry_id as string | null,
    erpnext_invoice_id: row.erpnext_invoice_id as string | null,
    amount: formatMinorUnits(minor, minorUnit),
    amount_minor: Number(minor),
    currency: row.currency as string,
    currency_minor_unit: minorUnit,
    payment_mode: row.payment_mode as PaymentMode | null,
    status: row.status as PaymentStatus,
    erpnext_status: row.erpnext_status as string,
    reference_no: (row.reference_no as string | null) ?? null,
    reference_date: (row.reference_date as string | null) ?? null,
    drawee_bank: (row.drawee_bank as string | null) ?? null,
    recorded_by: (row.recorded_by as string | null) ?? null,
    receipt_url: receiptUrlFor({ id: row.id as string, status: row.status as string }),
    payment_date: row.payment_date as string,
    confirmed_at: confirmedAt ? confirmedAt.toISOString() : null,
    last_synced_at: (row.last_synced_at as Date).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function readPaymentByDocname(
  tx: TransactionSql,
  schoolId: string,
  docname: string,
): Promise<PaymentRow | undefined> {
  const [row] = await tx<Record<string, unknown>[]>`
    SELECT ${tx.unsafe(CACHE_COLUMNS)}
    FROM app.payment_cache AS pc
    JOIN app.currencies AS c ON c.id = pc.currency_id
    WHERE pc.school_id = ${schoolId}::uuid AND pc.erpnext_docname = ${docname}
  `;
  return row ? parseCacheRow(row) : undefined;
}

export async function getPayment(
  tx: TransactionSql,
  schoolId: string,
  paymentId: string,
): Promise<PaymentRow> {
  // The id may be a local uuid or an ERPNext docname. Which one is decided here, not in SQL: a
  // guard in the WHERE clause does not stop Postgres folding `${paymentId}::uuid` while planning,
  // so a docname raised "invalid input syntax for type uuid" (a 500) instead of matching.
  const match = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(paymentId)
    ? tx`pc.id = ${paymentId}::uuid`
    : tx`pc.erpnext_docname = ${paymentId}`;
  const [row] = await tx<Record<string, unknown>[]>`
    SELECT ${tx.unsafe(CACHE_COLUMNS)}
    FROM app.payment_cache AS pc
    JOIN app.currencies AS c ON c.id = pc.currency_id
    WHERE pc.school_id = ${schoolId}::uuid AND ${match}
  `;

  if (!row) {
    throw new CodedHttpException(404, ERROR_CODES.PAYMENT_NOT_FOUND, "Payment not found");
  }
  return parseCacheRow(row);
}

/**
 * Reads app.students for the name search, so it runs in the finance identity transaction
 * (`withStudentIdentityTx`): a FINANCE caller cannot see student rows under its own RLS.
 */
export async function listPayments(
  tx: TransactionSql,
  schoolId: string,
  params: ListPaymentsParams,
): Promise<{ rows: PaymentRow[]; total: number; totals: PaymentTotal[] }> {
  const like = params.search ? likeContains(params.search) : null;
  const student = params.student_id ? tx` AND pc.student_id = ${params.student_id}::uuid` : tx``;
  const invoice = params.invoice_id ? tx` AND pc.erpnext_invoice_id = ${params.invoice_id}` : tx``;
  const mode = params.payment_mode ? tx` AND pc.payment_mode = ${params.payment_mode}` : tx``;
  const cashier = params.recorded_by ? tx` AND pc.recorded_by = ${params.recorded_by}::uuid` : tx``;
  const from = params.date_from ? tx` AND pc.payment_date >= ${params.date_from}::date` : tx``;
  const to = params.date_to ? tx` AND pc.payment_date <= ${params.date_to}::date` : tx``;
  const search = like
    ? tx` AND (
        pc.erpnext_docname ILIKE ${like}
        OR pc.erpnext_invoice_id ILIKE ${like}
        OR pc.reference_no ILIKE ${like}
        OR pc.student_id IN (
          SELECT s.id FROM app.students AS s
          WHERE s.school_id = ${schoolId}::uuid
            AND (s.first_name || ' ' || s.last_name ILIKE ${like} OR s.admission_number ILIKE ${like})
        )
      )`
    : tx``;
  const filters = tx`pc.school_id = ${schoolId}::uuid${student}${invoice}${mode}${cashier}${from}${to}${search}`;
  // The status filter narrows the rows but not the totals: totals only ever count confirmed money.
  const statusFilter = params.status ? tx` AND pc.status = ${params.status}` : tx``;

  const [rows, [count], totals] = await Promise.all([
    tx<Record<string, unknown>[]>`
      SELECT ${tx.unsafe(CACHE_COLUMNS)}
      FROM app.payment_cache AS pc
      JOIN app.currencies AS c ON c.id = pc.currency_id
      WHERE ${filters}${statusFilter}
      ORDER BY pc.payment_date DESC, pc.created_at DESC
      LIMIT ${params.limit} OFFSET ${params.offset}
    `,
    tx<{ total: number }[]>`
      SELECT count(*)::int AS total
      FROM app.payment_cache AS pc
      WHERE ${filters}${statusFilter}
    `,
    tx<{ currency: string; minor_unit: number; amount_minor: string; count: number }[]>`
      SELECT c.code AS currency, c.minor_unit, sum(pc.amount_minor)::text AS amount_minor,
             count(*)::int AS count
      FROM app.payment_cache AS pc
      JOIN app.currencies AS c ON c.id = pc.currency_id
      WHERE ${filters} AND pc.status = 'confirmed'
      GROUP BY c.code, c.minor_unit
      ORDER BY c.code
    `,
  ]);

  return {
    rows: rows.map(parseCacheRow),
    total: count?.total ?? 0,
    totals: totals.map((t) => ({
      currency: t.currency,
      amount: formatMinorUnits(BigInt(t.amount_minor), t.minor_unit),
      amount_minor: Number(t.amount_minor),
      count: t.count,
    })),
  };
}

/**
 * The display names of the staff who recorded payments (`recorded_by`), for the payments list and
 * the cash-up. Reads app.users, so it runs in the finance identity transaction
 * (`withStudentIdentityTx`) like the student names beside it. A user with no display name is named
 * by their email, which is what the school sees for them elsewhere.
 */
export async function staffNames(
  tx: TransactionSql,
  schoolId: string,
  userIds: readonly (string | null)[],
): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter((id): id is string => id !== null))];
  if (ids.length === 0) return new Map();
  const rows = await tx<{ id: string; name: string }[]>`
    SELECT id, coalesce(display_name, email) AS name
    FROM app.users
    WHERE school_id = ${schoolId}::uuid AND id = ANY(${ids}::uuid[])
  `;
  return new Map(rows.map((row) => [row.id, row.name]));
}

// ---------------------------------------------------------------------------
// Idempotency guard
// ---------------------------------------------------------------------------

/**
 * The hash that distinguishes a retry from a key collision.
 *
 * Keys are sorted so that two JSON bodies differing only in property order hash alike — a retry
 * through a proxy that reserialized the body is still a retry, and refusing it would be a false
 * positive on the one path that most needs to succeed.
 */
export function hashPaymentRequest(params: CreatePaymentParams): string {
  const canonical = JSON.stringify(
    Object.fromEntries(Object.entries(params).sort(([a], [b]) => a.localeCompare(b))),
  );
  return createHash("sha256").update(canonical).digest("hex");
}

interface IdempotencyRow {
  request_hash: string;
  erpnext_payment_entry_id: string | null;
}

type ReservationOutcome =
  | { kind: "reserved" }
  /** A completed earlier attempt; its result is replayed verbatim. */
  | { kind: "replay"; docname: string };

async function reserveIdempotencyKey(
  tx: TransactionSql,
  schoolId: string,
  idempotencyKey: string,
  requestHash: string,
): Promise<ReservationOutcome> {
  const inserted = await tx<{ id: string }[]>`
    INSERT INTO app.payment_idempotency_logs (school_id, idempotency_key, request_hash)
    VALUES (${schoolId}::uuid, ${idempotencyKey}, ${requestHash})
    ON CONFLICT (school_id, idempotency_key) DO NOTHING
    RETURNING id
  `;

  if (inserted.length > 0) return { kind: "reserved" };

  const [existing] = await tx<IdempotencyRow[]>`
    SELECT request_hash, erpnext_payment_entry_id
    FROM app.payment_idempotency_logs
    WHERE school_id = ${schoolId}::uuid AND idempotency_key = ${idempotencyKey}
  `;

  // The unique index just rejected our insert, so a row exists. If it is gone by the time we read,
  // a concurrent 4xx released it — treat that as a live conflict rather than reserving behind it.
  if (!existing) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.PAYMENT_IN_PROGRESS,
      "This idempotency key is being processed; retry shortly",
    );
  }

  if (existing.request_hash !== requestHash) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_IDEMPOTENCY_KEY_MISMATCH,
      "This Idempotency-Key was already used for a different payment request",
    );
  }

  if (!existing.erpnext_payment_entry_id) {
    // Either a concurrent request is mid-flight, or an earlier one died between posting and
    // recording. Indistinguishable from here, and both have the same safe answer: do not post.
    throw new CodedHttpException(
      409,
      ERROR_CODES.PAYMENT_IN_PROGRESS,
      "An earlier request with this Idempotency-Key has not finished; retry shortly",
    );
  }

  return { kind: "replay", docname: existing.erpnext_payment_entry_id };
}

// ---------------------------------------------------------------------------
// ERPNext payload
// ---------------------------------------------------------------------------

/**
 * The ERPNext Customer to bill, read from the locally cached invoice when possible.
 *
 * A Payment Entry needs a `party`, and the only authority on which Customer an invoice belongs to is
 * the invoice itself. `invoice_cache.erpnext_payload` already holds the whole Sales Invoice document
 * from when it was projected, so the common case costs no ERPNext round trip. When the invoice was
 * never cached, one GET answers it.
 *
 * Returning `undefined` is a valid outcome, not a failure: the payload then omits `party` and
 * ERPNext's own `set_missing_values` either resolves it or refuses the document. Refusing here
 * instead would be the gateway inventing a validation rule it does not own.
 */
async function resolveInvoiceParties(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  invoiceId: string,
  acceptLanguage?: string,
): Promise<{ party: string | undefined; company: string | undefined }> {
  const [cached] = await tx<{ customer: string | null; company: string | null }[]>`
    SELECT erpnext_payload->>'customer' AS customer, erpnext_payload->>'company' AS company
    FROM app.invoice_cache
    WHERE school_id = ${schoolId}::uuid AND erpnext_docname = ${invoiceId}
  `;
  if (cached?.customer && cached.company) {
    return { party: cached.customer, company: cached.company };
  }

  try {
    const response = await erpnext.get<{
      data?: { customer?: string | null; company?: string | null };
    }>(`${SALES_INVOICE_RESOURCE}/${encodeURIComponent(invoiceId)}`, { acceptLanguage });
    return {
      party: response.data.data?.customer ?? cached?.customer ?? undefined,
      company: response.data.data?.company ?? undefined,
    };
  } catch {
    // A failed lookup is not a failed payment. Fall through and let ERPNext decide on the POST,
    // where the error it returns is about the payment the caller actually asked for.
    return { party: cached?.customer ?? undefined, company: undefined };
  }
}

/**
 * The account the money is deposited into: the Mode of Payment's default account for the invoice's
 * company, as ERPNext itself configures it. ERPNext's own form fills this in from the same lookup,
 * but a Payment Entry created over REST does not, and ERPNext then refuses it ("Account Paid To"
 * missing). Asking ERPNext keeps the chart of accounts ERPNext's; a mode with no default account is
 * refused with ERPNext's own message, which tells finance what to set up.
 */
async function resolveDepositAccount(
  erpnext: TenantErpNext,
  mode: PaymentMode,
  company: string | undefined,
  acceptLanguage?: string,
): Promise<string | undefined> {
  if (!company) return undefined;
  const query = new URLSearchParams({ mode_of_payment: PAYMENT_MODE_MAP[mode], company });
  try {
    const response = await erpnext.get<{ message?: { account?: string | null } }>(
      `${BANK_CASH_ACCOUNT_METHOD}?${query.toString()}`,
      { acceptLanguage },
    );
    return response.data.message?.account ?? undefined;
  } catch (error) {
    translateErpNextError(error);
  }
}

/** Exported for tests: the document shape is part of this endpoint's contract with ERPNext. */
export function buildPaymentEntryPayload(
  // The caller resolves the date: the request's, or the school's local today (QA-044).
  params: CreatePaymentParams & { posting_date: string },
  schoolId: string,
  party: string | undefined,
  depositAccount?: string,
): Record<string, unknown> {
  const postingDate = params.posting_date;

  return {
    doctype: "Payment Entry",
    payment_type: "Receive",
    party_type: "Customer",
    ...(party ? { party } : {}),
    posting_date: postingDate,
    mode_of_payment: PAYMENT_MODE_MAP[params.payment_mode],
    ...(depositAccount ? { paid_to: depositAccount } : {}),
    paid_amount: params.amount,
    received_amount: params.amount,
    // Both currency fields are set from one input: this gateway never converts between currencies,
    // so a differing source/target rate is not a case it can produce. The rates themselves must
    // still be sent: a Payment Entry created over REST does not run the form's rate lookup, and
    // ERPNext refuses it with "Target Exchange Rate is mandatory" when they are missing.
    paid_from_account_currency: params.currency,
    source_exchange_rate: 1,
    target_exchange_rate: 1,
    ...(params.reference_no ? { reference_no: params.reference_no } : {}),
    ...(params.reference_date ? { reference_date: params.reference_date } : {}),
    ...(params.remarks ? { remarks: params.remarks } : {}),
    // Carried so ERPNext-side automation and the confirmation webhook can route back to this tenant
    // and student without re-deriving either. projection.ts reads custom_student_id.
    custom_school_id: schoolId,
    custom_student_id: params.student_id,
    references: [
      {
        reference_doctype: "Sales Invoice",
        reference_name: params.invoice_id,
        allocated_amount: params.amount,
      },
    ],
    // Submit rather than save a draft. ERPNext's overpayment and outstanding-balance validation runs
    // on submit; a draft would be accepted, settle nothing, and hide the rejection this endpoint is
    // contractually required to surface.
    docstatus: 1,
  };
}

// The only account sent is `paid_to`, and it is ERPNext's own answer: the Mode of Payment's
// per-company default (resolveDepositAccount). `paid_from` is left for ERPNext to derive from the
// customer's receivable account. Sending our own guesses would put a chart-of-accounts opinion in
// the gateway, which is exactly what it must not hold.

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

export interface CreatePaymentOptions {
  /**
   * The cashier stored on the payment. Defaults to the acting user (`context.userId`); a payment no
   * staff member took at the counter (a guardian's online payment) passes null.
   */
  recordedBy?: string | null;
}

export interface CreatePaymentResult {
  row: PaymentRow;
  /** True when an earlier request with this key produced the row, so no ERPNext call was made. */
  replayed: boolean;
}

export async function createPayment(
  database: Database,
  erpnextFactory: TenantErpNextFactory,
  context: TenantContext,
  params: CreatePaymentParams,
  idempotencyKey: string,
  acceptLanguage?: string,
  options: CreatePaymentOptions = {},
): Promise<CreatePaymentResult> {
  const schoolId = context.schoolId;
  const recordedBy =
    options.recordedBy === undefined ? (context.userId ?? null) : options.recordedBy;
  const requestHash = hashPaymentRequest(params);

  // --- Phase 1: reserve the key, and resolve everything that needs a transaction ---------------
  // Tagged rather than probed with `in`: the two arms share no fields, and a discriminant keeps the
  // narrowing explicit instead of relying on inference over a merged optional-property type.
  type Prepared =
    | { kind: "replay"; row: PaymentRow }
    | {
        kind: "forward";
        erpnext: TenantErpNext;
        party: string | undefined;
        depositAccount: string | undefined;
        currency: { id: string; code: string; minorUnit: number };
        /** The school's local date, the posting date when the request names none (QA-044). */
        today: string;
      };

  const prepared = await withTenantTx<Prepared>(database, context, async (tx) => {
    const outcome = await reserveIdempotencyKey(tx, schoolId, idempotencyKey, requestHash);

    if (outcome.kind === "replay") {
      const existing = await readPaymentByDocname(tx, schoolId, outcome.docname);
      // The guard says a Payment Entry exists but its projection does not. Answering 200 with a
      // fabricated body would be worse than admitting the inconsistency.
      if (!existing) {
        throw new CodedHttpException(
          409,
          ERROR_CODES.PAYMENT_IN_PROGRESS,
          "An earlier request with this Idempotency-Key is still being recorded; retry shortly",
        );
      }
      return { kind: "replay", row: existing };
    }

    // The client object outlives this transaction safely — it holds a base URL, an API key, and the
    // tenant's site host, none of which are transaction-scoped.
    const erpnext = await erpnextFactory.forSchool(tx, schoolId);
    const { party, company } = await resolveInvoiceParties(
      tx,
      erpnext,
      schoolId,
      params.invoice_id,
      acceptLanguage,
    );
    const depositAccount = await resolveDepositAccount(
      erpnext,
      params.payment_mode,
      company,
      acceptLanguage,
    );
    const currency = await getCurrencyByCode(tx, params.currency);
    if (!currency) {
      throw new CodedHttpException(
        400,
        ERROR_CODES.VALIDATION_FAILED,
        `Unknown or inactive currency: ${params.currency}`,
      );
    }
    return {
      kind: "forward",
      erpnext,
      party,
      depositAccount,
      currency,
      today: await schoolToday(tx),
    };
  });

  if (prepared.kind === "replay") {
    return { row: prepared.row, replayed: true };
  }

  const { erpnext, party, depositAccount, currency } = prepared;
  // Defaulted once, in the school's timezone, so ERPNext and the projection agree (QA-044).
  const posting = { ...params, posting_date: params.posting_date ?? prepared.today };

  // --- Phase 2: forward to ERPNext --------------------------------------------------------------
  let doc: ErpNextPaymentEntry;
  try {
    const response = await erpnext.post<{ data: ErpNextPaymentEntry }>(
      PAYMENT_ENTRY_RESOURCE,
      buildPaymentEntryPayload(posting, schoolId, party, depositAccount),
      { acceptLanguage },
    );
    doc = response.data.data;
  } catch (error) {
    // Release the key only when ERPNext proved it wrote nothing. On a timeout, a dropped connection,
    // or a 5xx the outcome is unknown and the reservation must stand, so the retry is refused rather
    // than duplicating a payment we cannot see.
    if (erpNextDefinitelyDidNotWrite(error)) {
      await withTenantTx(database, context, async (tx) => {
        await tx`
          DELETE FROM app.payment_idempotency_logs
          WHERE school_id = ${schoolId}::uuid
            AND idempotency_key = ${idempotencyKey}
            AND erpnext_payment_entry_id IS NULL
        `;
      });
    }
    translateErpNextError(error, {
      notFound: {
        code: ERROR_CODES.PAYMENT_NOT_FOUND,
        message: "ERPNext could not find the invoice or party for this payment",
      },
    });
  }

  const docname = doc.name?.trim();
  if (!docname) {
    // ERPNext answered 2xx without naming the document. The reservation stays: something may exist
    // there, and we cannot identify it to reconcile against.
    throw new CodedHttpException(
      502,
      ERROR_CODES.ERPNEXT_UNAVAILABLE,
      "ERPNext accepted the payment but returned no document name",
    );
  }

  // --- Phase 3: fill in the reservation, project the cache row, audit ---------------------------
  const amountMinor = toMinorUnits(params.amount, currency.minorUnit);
  const postingDate = posting.posting_date;

  const row = await withTenantTx(database, context, async (tx) => {
    await tx`
      UPDATE app.payment_idempotency_logs
      SET erpnext_payment_entry_id = ${docname}
      WHERE school_id = ${schoolId}::uuid AND idempotency_key = ${idempotencyKey}
    `;

    // The forwarder INSERTs, `projection.ts` UPDATEs. The split is deliberate: only the request knows
    // the student, the mode, the requested invoice, and the key, while only ERPNext knows the
    // confirmed status and the receipt. Neither writes the other's columns.
    //
    // status is 'pending' even though the document was submitted: confirmation is the webhook's to
    // deliver, and it is also what supplies receipt_url. Trusting our own read of the POST response
    // would report money as settled before the system of record said so.
    const [inserted] = await tx<{ id: string }[]>`
      INSERT INTO app.payment_cache (
        school_id, student_id, currency_id, erpnext_docname, erpnext_status,
        amount_minor, payment_date, erpnext_invoice_id, payment_mode, status,
        idempotency_key, erpnext_payload, last_synced_at,
        recorded_by, reference_no, reference_date, drawee_bank
      ) VALUES (
        ${schoolId}::uuid,
        ${params.student_id}::uuid,
        ${currency.id}::uuid,
        ${docname},
        ${doc.docstatus === 1 ? "submitted" : doc.docstatus === 2 ? "cancelled" : "draft"},
        ${amountMinor.toString()}::bigint,
        ${postingDate}::date,
        ${params.invoice_id},
        ${params.payment_mode},
        'pending',
        ${idempotencyKey},
        ${tx.json(doc as unknown as JSONValue)}::jsonb,
        CURRENT_TIMESTAMP,
        ${recordedBy}::uuid,
        ${params.reference_no ?? null},
        ${params.reference_date ?? null}::date,
        ${params.drawee_bank ?? null}
      )
      ON CONFLICT (school_id, erpnext_docname) DO UPDATE
        SET erpnext_status  = EXCLUDED.erpnext_status,
            amount_minor    = EXCLUDED.amount_minor,
            erpnext_payload = EXCLUDED.erpnext_payload,
            last_synced_at  = EXCLUDED.last_synced_at,
            updated_at      = CURRENT_TIMESTAMP
      RETURNING id
    `;

    await upsertMapping(tx, schoolId, "payment", inserted!.id, docname);

    // Deliberately narrow: the ERPNext document, the money, and the mode. No Idempotency-Key and no
    // reference_no — the first is a client credential for replay and the second is bank data, and
    // audit rows are read far more widely than either deserves.
    await emitAuditLog(tx, {
      action: "insert",
      targetTable: "payment_cache",
      targetId: inserted!.id,
      newValues: {
        erpnext_doctype: "Payment Entry",
        erpnext_payment_entry_id: docname,
        erpnext_invoice_id: params.invoice_id,
        student_id: params.student_id,
        amount_minor: Number(amountMinor),
        currency: currency.code,
        payment_mode: params.payment_mode,
        status: "pending",
      },
    });

    const projected = await readPaymentByDocname(tx, schoolId, docname);
    if (!projected) {
      throw new Error(`payment cache row vanished immediately after insert: ${docname}`);
    }
    return projected;
  });

  return { row, replayed: false };
}
