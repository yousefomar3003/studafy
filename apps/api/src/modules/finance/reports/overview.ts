/**
 * The finance overview behind the finance dashboard's statistics: what was billed and collected in
 * a date range, what is still owed and how late, how money came in, and which grades owe it.
 * Read from Studafy's own invoice and payment records (app.invoice_cache, app.payment_cache), not
 * ERPNext, so it answers while ERPNext is down and costs a handful of indexed queries.
 *
 * Money stays per currency and is never summed across currencies. Issued invoices only (drafts and
 * cancelled ones are not debt); confirmed payments only (a pending one has not settled, a reversed
 * one was a mistake). "Outstanding", "overdue", the aging buckets and the by-grade figures are as
 * of today; "invoiced", "collected", the trend, the methods and the invoice status follow the
 * range. A grade or section filter narrows everything to students placed there this school year
 * (`class-scope.ts`), so run it through `withStudentIdentityTx`.
 */

import { createRoute, z } from "@hono/zod-openapi";
import { dateSchema, uuidSchema } from "@studafy/shared-schemas";

import { standardResponses } from "../../../openapi/responses";
import { classFilterQueryShape, classFilterSql, placementYearSql } from "../class-scope";

import type { PendingQuery, Row, TransactionSql } from "postgres";

/** The longest range one request may cover: a school year and a bit (as collections-by-method). */
export const OVERVIEW_MAX_DAYS = 400;

const LIVE_INVOICE = "lower(ic.erpnext_status) NOT IN ('draft', 'cancelled')";

export const FINANCE_OVERVIEW_INTERVALS = ["day", "week", "month"] as const;

export const financeOverviewQuerySchema = z
  .object({
    from_date: dateSchema,
    to_date: dateSchema,
    interval: z.enum(FINANCE_OVERVIEW_INTERVALS).default("day").openapi({
      description:
        "Bucket size of the collections trend: weeks start on Monday, months on the 1st.",
    }),
    ...classFilterQueryShape,
  })
  .refine((q) => q.from_date <= q.to_date, {
    message: "from_date must be on or before to_date",
    path: ["to_date"],
  })
  .refine(
    (q) => (Date.parse(q.to_date) - Date.parse(q.from_date)) / 86_400_000 < OVERVIEW_MAX_DAYS,
    { message: `The range may cover at most ${OVERVIEW_MAX_DAYS} days`, path: ["to_date"] },
  );

// Every nested object is a named component: generated clients (the mobile app's among them) name
// an inline object after its field, and "overdue" or "aging" would collide with other models.
const amount = z
  .object({ amount_minor: z.number().int(), count: z.number().int() })
  .openapi("FinanceOverviewAmount");
const owed = z
  .object({ amount_minor: z.number().int(), count: z.number().int(), students: z.number().int() })
  .openapi("FinanceOverviewOwed");

export const financeOverviewCurrencySchema = z
  .object({
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    invoiced: amount.describe("Invoices issued in the range."),
    collected: amount.describe("Confirmed payments received in the range."),
    outstanding: owed.describe("Still owed today, on every issued invoice."),
    overdue: owed.describe("The part of `outstanding` past its due date."),
    trend: z
      .array(
        z
          .object({ bucket_start: dateSchema, collected_minor: z.number().int() })
          .openapi("FinanceOverviewTrendPoint"),
      )
      .openapi({ description: "Collected per bucket; only buckets that received money." }),
    by_method: z
      .array(
        z
          .object({
            payment_mode: z.string().nullable().openapi({
              description:
                "cash, bank_transfer, card_external or cheque; null for a mode Studafy does not know.",
            }),
            amount_minor: z.number().int(),
            count: z.number().int(),
          })
          .openapi("FinanceOverviewMethod"),
      )
      .openapi({ description: "Collected in the range per payment method, largest first." }),
    invoice_states: z
      .object({
        paid: z.number().int(),
        partly_paid: z.number().int(),
        unpaid: z.number().int(),
        overdue: z.number().int(),
      })
      .openapi("FinanceOverviewInvoiceStates", {
        description:
          "Invoices issued in the range by where they stand today: paid in full, partly paid, " +
          "unpaid and not yet due, and owing past their due date.",
      }),
    aging: z
      .object({
        not_due: z.number().int(),
        days_1_30: z.number().int(),
        days_31_60: z.number().int(),
        days_61_90: z.number().int(),
        days_90_plus: z.number().int(),
      })
      .openapi("FinanceOverviewAging", {
        description: "What is owed today, in minor units, by days past due.",
      }),
    by_grade: z
      .array(
        z
          .object({
            id: uuidSchema.nullable().openapi({
              description: "The grade, or the section when a grade is chosen; null for unplaced.",
            }),
            name: z.string().nullable(),
            name_ar: z.string().nullable(),
            outstanding_minor: z.number().int(),
            overdue_minor: z.number().int(),
            students: z.number().int(),
          })
          .openapi("FinanceOverviewGradeRow"),
      )
      .openapi({
        description:
          "What is owed today per grade (per section of the chosen grade), most owed first.",
      }),
  })
  .openapi("FinanceOverviewCurrency");

export const financeOverviewSchema = z
  .object({
    from_date: dateSchema,
    to_date: dateSchema,
    interval: z.enum(FINANCE_OVERVIEW_INTERVALS),
    currencies: z.array(financeOverviewCurrencySchema).openapi({
      description: "One entry per currency with any activity, the busiest first.",
    }),
  })
  .openapi("FinanceOverview");

export type FinanceOverview = z.infer<typeof financeOverviewSchema>;
type FinanceOverviewQuery = z.infer<typeof financeOverviewQuerySchema>;
type CurrencyOverview = FinanceOverview["currencies"][number];

export const financeOverviewRoute = createRoute({
  method: "get",
  path: "/api/finance/reports/overview",
  tags: ["Finance"],
  operationId: "getFinanceOverview",
  summary: "Finance overview for a date range",
  description:
    "Billed and collected in the range, owed and overdue today, collections over time and by " +
    "method, invoice status, aging and what each grade owes, per currency. Read from Studafy's " +
    "invoice and payment records, so it answers while ERPNext is unavailable.",
  security: [{ bearerAuth: [] }],
  request: { query: financeOverviewQuerySchema },
  responses: standardResponses(
    { 200: { description: "The finance overview.", schema: financeOverviewSchema } },
    [400, 401, 403, 500],
  ),
});

const toNumber = (value: string | number | null | undefined) => Number(value ?? 0);

/** Run through `withStudentIdentityTx`: the grade filter and groups read students' placements. */
export async function financeOverview(
  tx: TransactionSql,
  schoolId: string,
  query: FinanceOverviewQuery,
): Promise<FinanceOverview> {
  const { from_date: from, to_date: to, interval } = query;
  const filter = { grade_level_id: query.grade_level_id, section_id: query.section_id };
  const invoiceScope = classFilterSql(tx, schoolId, tx`ic.student_id`, filter);
  const paymentScope = classFilterSql(tx, schoolId, tx`pc.student_id`, filter);
  const liveInvoices: PendingQuery<Row[]> = tx`
    SELECT ic.* FROM app.invoice_cache AS ic
    WHERE ic.school_id = ${schoolId}::uuid AND ${tx.unsafe(LIVE_INVOICE)} ${invoiceScope}
  `;
  const confirmedPayments: PendingQuery<Row[]> = tx`
    SELECT pc.* FROM app.payment_cache AS pc
    WHERE pc.school_id = ${schoolId}::uuid AND pc.status = 'confirmed'
      AND pc.payment_date BETWEEN ${from}::date AND ${to}::date ${paymentScope}
  `;

  const invoiceRows = await tx<
    {
      currency_id: string;
      invoiced_minor: string;
      invoiced_count: number;
      outstanding_minor: string;
      outstanding_count: number;
      outstanding_students: number;
      overdue_minor: string;
      overdue_count: number;
      overdue_students: number;
      paid: number;
      partly_paid: number;
      unpaid: number;
      overdue: number;
      not_due: string;
      days_1_30: string;
      days_31_60: string;
      days_61_90: string;
      days_90_plus: string;
    }[]
  >`
    WITH inv AS (${liveInvoices}),
    today AS (SELECT app.school_today() AS d)
    SELECT inv.currency_id,
      coalesce(sum(total_amount_minor) FILTER (WHERE in_range), 0)::text AS invoiced_minor,
      count(*) FILTER (WHERE in_range)::int AS invoiced_count,
      coalesce(sum(outstanding_amount_minor), 0)::text AS outstanding_minor,
      count(*) FILTER (WHERE outstanding_amount_minor > 0)::int AS outstanding_count,
      count(DISTINCT student_id) FILTER (WHERE outstanding_amount_minor > 0)::int
        AS outstanding_students,
      coalesce(sum(outstanding_amount_minor) FILTER (WHERE late), 0)::text AS overdue_minor,
      count(*) FILTER (WHERE late)::int AS overdue_count,
      count(DISTINCT student_id) FILTER (WHERE late)::int AS overdue_students,
      count(*) FILTER (WHERE in_range AND outstanding_amount_minor <= 0)::int AS paid,
      count(*) FILTER (WHERE in_range AND NOT late AND outstanding_amount_minor > 0
        AND outstanding_amount_minor < total_amount_minor)::int AS partly_paid,
      count(*) FILTER (WHERE in_range AND NOT late AND outstanding_amount_minor > 0
        AND outstanding_amount_minor >= total_amount_minor)::int AS unpaid,
      count(*) FILTER (WHERE in_range AND late)::int AS overdue,
      coalesce(sum(outstanding_amount_minor) FILTER (WHERE NOT late), 0)::text AS not_due,
      coalesce(sum(outstanding_amount_minor) FILTER (WHERE late AND age <= 30), 0)::text
        AS days_1_30,
      coalesce(sum(outstanding_amount_minor) FILTER (WHERE late AND age BETWEEN 31 AND 60), 0)::text
        AS days_31_60,
      coalesce(sum(outstanding_amount_minor) FILTER (WHERE late AND age BETWEEN 61 AND 90), 0)::text
        AS days_61_90,
      coalesce(sum(outstanding_amount_minor) FILTER (WHERE late AND age > 90), 0)::text
        AS days_90_plus
    FROM (
      SELECT inv.*,
        inv.issued_date BETWEEN ${from}::date AND ${to}::date AS in_range,
        (inv.outstanding_amount_minor > 0 AND inv.due_date < today.d) AS late,
        (today.d - inv.due_date) AS age
      FROM inv, today
    ) AS inv
    GROUP BY inv.currency_id
  `;

  const paymentRows = await tx<
    { currency_id: string; payment_mode: string | null; amount_minor: string; count: number }[]
  >`
    SELECT currency_id, payment_mode, sum(amount_minor)::text AS amount_minor, count(*)::int AS count
    FROM (${confirmedPayments}) AS pc
    GROUP BY currency_id, payment_mode
  `;

  const trendRows = await tx<{ currency_id: string; bucket_start: string; amount_minor: string }[]>`
    SELECT currency_id,
           date_trunc(${interval}, payment_date::timestamp)::date::text AS bucket_start,
           sum(amount_minor)::text AS amount_minor
    FROM (${confirmedPayments}) AS pc
    GROUP BY 1, 2
    ORDER BY 2
  `;

  // By grade school-wide; by section within a chosen grade or section.
  const bySection = Boolean(query.grade_level_id || query.section_id);
  const gradeRows = await tx<
    {
      currency_id: string;
      id: string | null;
      name: string | null;
      name_ar: string | null;
      outstanding_minor: string;
      overdue_minor: string;
      students: number;
    }[]
  >`
    WITH placement AS (
      SELECT ss.student_id,
             ${bySection ? tx`sec.id` : tx`g.id`} AS id,
             ${bySection ? tx`g.name || ' – ' || sec.name` : tx`g.name`} AS name,
             ${bySection ? tx`g.name_ar || ' – ' || sec.name_ar` : tx`g.name_ar`} AS name_ar
      FROM app.student_sections AS ss
      JOIN app.sections AS sec ON sec.id = ss.section_id AND sec.school_id = ss.school_id
      JOIN app.grade_levels AS g ON g.id = sec.grade_level_id AND g.school_id = sec.school_id
      WHERE ss.school_id = ${schoolId}::uuid
        AND ss.academic_year_id = ${placementYearSql(tx, schoolId)}
    )
    SELECT inv.currency_id, p.id, p.name, p.name_ar,
           sum(inv.outstanding_amount_minor)::text AS outstanding_minor,
           coalesce(sum(inv.outstanding_amount_minor)
             FILTER (WHERE inv.due_date < app.school_today()), 0)::text AS overdue_minor,
           count(DISTINCT inv.student_id)::int AS students
    FROM (${liveInvoices}) AS inv
    LEFT JOIN placement AS p ON p.student_id = inv.student_id
    WHERE inv.outstanding_amount_minor > 0
    GROUP BY inv.currency_id, p.id, p.name, p.name_ar
    ORDER BY sum(inv.outstanding_amount_minor) DESC
  `;

  const currencyIds = [...new Set([...invoiceRows, ...paymentRows].map((row) => row.currency_id))];
  if (currencyIds.length === 0) return { from_date: from, to_date: to, interval, currencies: [] };
  const currencies = await tx<{ id: string; code: string; minor_unit: number }[]>`
    SELECT id, code, minor_unit FROM app.currencies WHERE id = ANY(${currencyIds}::uuid[])
  `;

  const result: CurrencyOverview[] = currencies.map((currency) => {
    const inv = invoiceRows.find((row) => row.currency_id === currency.id);
    const payments = paymentRows.filter((row) => row.currency_id === currency.id);
    return {
      currency: currency.code,
      currency_minor_unit: currency.minor_unit,
      invoiced: { amount_minor: toNumber(inv?.invoiced_minor), count: inv?.invoiced_count ?? 0 },
      collected: {
        amount_minor: payments.reduce((sum, row) => sum + toNumber(row.amount_minor), 0),
        count: payments.reduce((sum, row) => sum + row.count, 0),
      },
      outstanding: {
        amount_minor: toNumber(inv?.outstanding_minor),
        count: inv?.outstanding_count ?? 0,
        students: inv?.outstanding_students ?? 0,
      },
      overdue: {
        amount_minor: toNumber(inv?.overdue_minor),
        count: inv?.overdue_count ?? 0,
        students: inv?.overdue_students ?? 0,
      },
      trend: trendRows
        .filter((row) => row.currency_id === currency.id)
        .map((row) => ({
          bucket_start: row.bucket_start,
          collected_minor: toNumber(row.amount_minor),
        })),
      by_method: payments
        .map((row) => ({
          payment_mode: row.payment_mode,
          amount_minor: toNumber(row.amount_minor),
          count: row.count,
        }))
        .sort((a, b) => b.amount_minor - a.amount_minor),
      invoice_states: {
        paid: inv?.paid ?? 0,
        partly_paid: inv?.partly_paid ?? 0,
        unpaid: inv?.unpaid ?? 0,
        overdue: inv?.overdue ?? 0,
      },
      aging: {
        not_due: toNumber(inv?.not_due),
        days_1_30: toNumber(inv?.days_1_30),
        days_31_60: toNumber(inv?.days_31_60),
        days_61_90: toNumber(inv?.days_61_90),
        days_90_plus: toNumber(inv?.days_90_plus),
      },
      by_grade: gradeRows
        .filter((row) => row.currency_id === currency.id)
        .map((row) => ({
          id: row.id,
          name: row.name,
          name_ar: row.name_ar,
          outstanding_minor: toNumber(row.outstanding_minor),
          overdue_minor: toNumber(row.overdue_minor),
          students: row.students,
        })),
    };
  });

  const activity = (entry: CurrencyOverview) =>
    entry.invoiced.amount_minor + entry.collected.amount_minor + entry.outstanding.amount_minor;
  result.sort((a, b) => activity(b) - activity(a));
  return { from_date: from, to_date: to, interval, currencies: result };
}
