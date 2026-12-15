import { decimalToMinor } from "@studafy/billing";
import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { formatMinorUnits } from "../currency";
import { einvoiceQrFor } from "../einvoicing/service";
import {
  instalmentStatusOn,
  invoiceDiscountMinor,
  invoiceLines,
  paymentStatusOf,
} from "../family/tuition";
import { getPayment, staffNames } from "../payments/service";
import { getRefund } from "../refunds/service";

import type { InvoicePdfInput, ReceiptInput, RefundReceiptInput } from "./render";
import type { TransactionSql } from "postgres";

/**
 * Everything one receipt shows, for a reader who may see it: finance staff (`allowAll`), or a
 * guardian linked to the payment's student. Anyone else gets the same 404 as a payment that does
 * not exist, so the endpoint cannot be used to probe for payments.
 *
 * Runs as studafy_admin with the tenant scope set: a guardian cannot read finance rows and FINANCE
 * cannot read students, and the receipt needs both.
 */
export async function loadReceipt(
  tx: TransactionSql,
  schoolId: string,
  paymentId: string,
  reader: { userId: string; allowAll: boolean },
  locale: "en" | "ar",
): Promise<ReceiptInput> {
  const payment = await getPayment(tx, schoolId, paymentId);

  if (!reader.allowAll) {
    const [linked] = await tx<{ ok: boolean }[]>`
      SELECT true AS ok
      FROM app.parent_child_links
      WHERE school_id = ${schoolId}::uuid
        AND student_id = ${payment.student_id}::uuid
        AND parent_user_id = ${reader.userId}::uuid
      LIMIT 1
    `;
    if (!linked) {
      throw new CodedHttpException(404, ERROR_CODES.PAYMENT_NOT_FOUND, "Payment not found");
    }
  }

  const details = await receiptParties(tx, schoolId, payment.student_id);
  const cashier = payment.recorded_by
    ? (await staffNames(tx, schoolId, [payment.recorded_by])).get(payment.recorded_by)
    : undefined;

  return {
    locale,
    schoolName: details?.school_name ?? "",
    taxRegistrationNumber: details?.tax_registration_number ?? null,
    receiptNumber: payment.erpnext_payment_entry_id ?? payment.id,
    paymentDate: payment.payment_date,
    status: payment.status,
    studentName: details?.student_name ?? "",
    admissionNumber: details?.admission_number ?? "",
    familyName: details?.family_name ?? null,
    invoiceId: payment.erpnext_invoice_id,
    einvoiceQr: await einvoiceQrFor(tx, schoolId, payment.erpnext_invoice_id),
    amount: payment.amount,
    currency: payment.currency,
    paymentMode: payment.payment_mode,
    referenceNo: payment.reference_no,
    referenceDate: payment.reference_date,
    draweeBank: payment.drawee_bank,
    recordedBy: cashier ?? null,
    generatedAt: new Date(),
  };
}

/** The school, student and family a receipt names. */
interface ReceiptParties {
  school_name: string;
  tax_registration_number: string | null;
  student_name: string;
  admission_number: string;
  family_name: string | null;
}

async function receiptParties(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
): Promise<ReceiptParties | undefined> {
  const [details] = await tx<ReceiptParties[]>`
    SELECT school.name AS school_name,
           (SELECT tax.registration_number FROM app.school_tax_settings AS tax
            WHERE tax.school_id = school.id) AS tax_registration_number,
           coalesce(student.preferred_name, student.first_name) || ' ' || student.last_name
             AS student_name,
           student.admission_number,
           (SELECT family.display_name
            FROM app.parent_child_links AS link
            JOIN app.families AS family
              ON family.id = link.family_id AND family.school_id = link.school_id
            WHERE link.school_id = student.school_id AND link.student_id = student.id
            ORDER BY family.created_at, family.id
            LIMIT 1) AS family_name
    FROM app.students AS student
    JOIN app.schools AS school ON school.id = student.school_id
    WHERE student.school_id = ${schoolId}::uuid AND student.id = ${studentId}::uuid
  `;

  return details;
}

/**
 * Everything a refund receipt shows: a refund the school handed back to the family (settlement
 * paid_out), for finance staff. A refund that handed nothing back (taken off the invoice, or kept
 * as credit) has no receipt. Runs like loadReceipt, as studafy_admin with the tenant scope set,
 * since the receipt reads both the refund and the student.
 */
export async function loadRefundReceipt(
  tx: TransactionSql,
  schoolId: string,
  refundId: string,
  locale: "en" | "ar",
): Promise<RefundReceiptInput> {
  const refund = await getRefund(tx, schoolId, refundId);
  if (
    refund.kind !== "credit_note" ||
    refund.status !== "completed" ||
    refund.settlement !== "paid_out" ||
    refund.payout_mode === "credit" ||
    !refund.erpnext_credit_note_id
  ) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.REFUND_INVALID_STATUS,
      "Only a refund handed back to the family has a receipt",
    );
  }
  const details = await receiptParties(tx, schoolId, refund.student_id);
  // The day it was paid out at the school, not the server's UTC date (QA-044).
  const [day] = await tx<{ date: string }[]>`
    SELECT app.school_today(${refund.completed_at}::timestamptz)::text AS date
  `;

  return {
    locale,
    schoolName: details?.school_name ?? "",
    taxRegistrationNumber: details?.tax_registration_number ?? null,
    receiptNumber: refund.erpnext_credit_note_id,
    refundDate: day?.date ?? refund.completed_at!.slice(0, 10),
    studentName: details?.student_name ?? "",
    admissionNumber: details?.admission_number ?? "",
    familyName: details?.family_name ?? null,
    invoiceId: refund.erpnext_invoice_id,
    paidOutAmount: refund.paid_out_amount,
    refundAmount: refund.amount,
    currency: refund.currency,
    payoutMode: refund.payout_mode,
    reason: refund.reason_code,
    notes: refund.reason_notes,
    generatedAt: new Date(),
  };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Everything the printable invoice shows, for a reader who may see it: finance staff (`allowAll`),
 * or a guardian linked to the invoice's student. Anyone else, and a draft, gets the same 404 as an
 * invoice that does not exist. `invoiceId` is the Studafy id or the ERPNext Sales Invoice name.
 *
 * Read from the finance cache (the invoice's ERPNext document is stored with it), so it is there
 * exactly when the invoice is in the parent's app. Runs like loadReceipt, as studafy_admin with the
 * tenant scope set.
 */
export async function loadInvoicePdf(
  tx: TransactionSql,
  schoolId: string,
  invoiceId: string,
  reader: { userId: string; allowAll: boolean },
  locale: "en" | "ar",
): Promise<InvoicePdfInput> {
  // Decided here, not in SQL: Postgres may fold `${invoiceId}::uuid` while planning, before any
  // guard in the WHERE clause, and a docname is not a uuid.
  const byId = UUID_PATTERN.test(invoiceId)
    ? tx`ic.id = ${invoiceId}::uuid`
    : tx`ic.erpnext_docname = ${invoiceId}`;
  const [invoice] = await tx<
    {
      student_id: string;
      erpnext_docname: string;
      erpnext_status: string;
      issued_date: string;
      due_date: string | null;
      total_amount_minor: string;
      outstanding_amount_minor: string;
      currency: string;
      minor_unit: number;
      payload: Record<string, unknown>;
      period_title: string | null;
      today: string;
    }[]
  >`
    SELECT ic.student_id, ic.erpnext_docname, ic.erpnext_status,
           ic.issued_date::text AS issued_date, ic.due_date::text AS due_date,
           ic.total_amount_minor::text, ic.outstanding_amount_minor::text,
           c.code AS currency, c.minor_unit,
           jsonb_build_object(
             'items', ic.erpnext_payload -> 'items',
             'discount_amount', ic.erpnext_payload -> 'discount_amount',
             'total_taxes_and_charges', ic.erpnext_payload -> 'total_taxes_and_charges'
           ) AS payload,
           (SELECT batch.period_title
            FROM app.invoice_batch_items AS item
            JOIN app.invoice_batches AS batch
              ON batch.id = item.batch_id AND batch.school_id = item.school_id
            WHERE item.school_id = ic.school_id AND item.student_id = ic.student_id
              AND item.erpnext_docname = ic.erpnext_docname
            ORDER BY item.created_at DESC
            LIMIT 1) AS period_title,
           app.school_today()::text AS today
    FROM app.invoice_cache AS ic
    JOIN app.currencies AS c ON c.id = ic.currency_id
    WHERE ic.school_id = ${schoolId}::uuid
      AND lower(ic.erpnext_status) <> 'draft'
      AND ${byId}
  `;
  const notFound = () =>
    new CodedHttpException(404, ERROR_CODES.INVOICE_NOT_FOUND, "Invoice not found");
  if (!invoice) throw notFound();

  if (!reader.allowAll) {
    const [linked] = await tx<{ ok: boolean }[]>`
      SELECT true AS ok
      FROM app.parent_child_links
      WHERE school_id = ${schoolId}::uuid
        AND student_id = ${invoice.student_id}::uuid
        AND parent_user_id = ${reader.userId}::uuid
      LIMIT 1
    `;
    if (!linked) throw notFound();
  }

  const minorUnit = invoice.minor_unit;
  const total = BigInt(invoice.total_amount_minor);
  const outstanding = BigInt(invoice.outstanding_amount_minor);
  const discount = invoiceDiscountMinor(invoice.payload, minorUnit);
  const tax = decimalToMinor(
    invoice.payload.total_taxes_and_charges as number | string | null,
    minorUnit,
  );
  const plan = await tx<
    {
      due_date: string;
      total_amount_minor: string;
      outstanding_amount_minor: string;
      status: "pending" | "partially_paid" | "paid" | "overdue";
    }[]
  >`
    SELECT due_date::text AS due_date, total_amount_minor::text, outstanding_amount_minor::text,
           status
    FROM app.installment_cache
    WHERE school_id = ${schoolId}::uuid
      AND left(erpnext_fee_schedule_id, ${invoice.erpnext_docname.length + 1})
        = ${`${invoice.erpnext_docname}#`}
    ORDER BY due_date, erpnext_fee_schedule_id
  `;
  const cancelled = invoice.erpnext_status.toLowerCase() === "cancelled";
  const details = await receiptParties(tx, schoolId, invoice.student_id);
  const format = (minor: bigint) => formatMinorUnits(minor, minorUnit);

  return {
    locale,
    schoolName: details?.school_name ?? "",
    taxRegistrationNumber: details?.tax_registration_number ?? null,
    invoiceNumber: invoice.erpnext_docname,
    issuedDate: invoice.issued_date,
    dueDate: invoice.due_date,
    periodTitle: invoice.period_title,
    studentName: details?.student_name ?? "",
    admissionNumber: details?.admission_number ?? "",
    familyName: details?.family_name ?? null,
    currency: invoice.currency,
    lines: invoiceLines(invoice.payload, minorUnit).map((line) => ({
      name: line.itemName,
      amount: format(line.amountMinor),
    })),
    grossAmount: format(total + discount),
    discountAmount: discount > 0n ? format(discount) : null,
    taxAmount: tax > 0n ? format(tax) : null,
    totalAmount: format(total),
    paidAmount: format(total - outstanding),
    outstandingAmount: format(outstanding),
    instalments: plan.map((row) => ({
      dueDate: row.due_date,
      amount: format(BigInt(row.total_amount_minor)),
      status: instalmentStatusOn(
        row.status,
        row.due_date,
        BigInt(row.outstanding_amount_minor),
        invoice.today,
      ),
    })),
    status: cancelled
      ? "cancelled"
      : paymentStatusOf(
          {
            currency: invoice.currency,
            minorUnit,
            totalMinor: total,
            outstandingMinor: outstanding,
            discountMinor: discount,
            dueDate: invoice.due_date,
            isPreviousBalance: false,
            lines: [],
            instalments: plan.map((row) => ({
              dueDate: row.due_date,
              outstandingMinor: BigInt(row.outstanding_amount_minor),
            })),
          },
          invoice.today,
        ),
    generatedAt: new Date(),
  };
}
