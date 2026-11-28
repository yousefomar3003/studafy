import { z } from "@hono/zod-openapi";
import { LICENSE_PAYMENT_LINK_MAX_LENGTH } from "@studafy/constants";
import { MAX_CUSTOM_INSTALMENTS, PAYMENT_PLANS } from "@studafy/license-pricing";

import {
  INVOICE_STATUSES,
  PLATFORM_INVOICE_PAGE_DEFAULT,
  PLATFORM_INVOICE_PAGE_MAX,
} from "./invoices";
import { QUOTE_STATUSES } from "./quotes";
import { audienceSchema, licenseCommitmentSchema, proposedInstalmentSchema } from "./schemas";
import { AUDIENCES } from "./service";

/**
 * OpenAPI schemas for license pricing, quotes, invoices and payments (session 3). Every nested
 * object and every enum carries its own `.openapi("Name")`, and every enum used in a query also
 * appears in a response body: the Dart client generator collides on inline names and emits no model
 * for an enum seen only in a query. A *nullable* enum is the exception: a nullable reference to a
 * named enum becomes a wrapper class the generator cannot compile, so nullable enum properties stay
 * inline (the generator names them after their parent schema and property, which is unique), and the
 * list filters echoed in responses take an "all" value instead of null.
 */

const uuid = z.string().uuid();
const minor = z.number().int();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const currencyCode = z.string().regex(/^[A-Z]{3}$/);
const reason = z.string().trim().min(1).max(500);

export const volumeBasisSchema = z.enum(["per_audience", "overall"]).openapi("LicenseVolumeBasis");
export const quoteKindSchema = z
  .enum(["new", "seat_increase", "extension"])
  .openapi("LicenseQuoteKind");
export const quoteStatusSchema = z.enum(QUOTE_STATUSES).openapi("LicenseQuoteStatus");
export const invoiceStatusSchema = z.enum(INVOICE_STATUSES).openapi("LicenseInvoiceStatus");
export const invoiceFilterSchema = z
  .enum(["all", ...INVOICE_STATUSES, "unpaid", "overdue"])
  .openapi("LicenseInvoiceFilter");
/** An audience, or none: inline, see above. */
const nullableAudience = () => z.enum(AUDIENCES).nullable();
const receiptStatusSchema = z.enum(["pending", "matched"]).openapi("LicenseReceiptStatus");

// ---------------------------------------------------------------------------------------------------
// Parameters and queries
// ---------------------------------------------------------------------------------------------------

const pathUuid = (name: string) => uuid.openapi({ param: { name, in: "path" } });

export const currencyParamsSchema = z.object({
  currencyCode: currencyCode.openapi({ param: { name: "currencyCode", in: "path" } }),
});
export const platformQuoteParamsSchema = z.object({
  schoolId: pathUuid("schoolId"),
  quoteId: pathUuid("quoteId"),
});
export const platformSchoolOnlyParamsSchema = z.object({ schoolId: pathUuid("schoolId") });
export const platformInvoiceParamsSchema = z.object({
  schoolId: pathUuid("schoolId"),
  invoiceId: pathUuid("invoiceId"),
});
export const platformInstalmentParamsSchema = z.object({
  schoolId: pathUuid("schoolId"),
  invoiceId: pathUuid("invoiceId"),
  instalmentId: pathUuid("instalmentId"),
});
export const platformPaymentParamsSchema = z.object({
  schoolId: pathUuid("schoolId"),
  paymentId: pathUuid("paymentId"),
});
export const platformReceiptParamsSchema = z.object({
  schoolId: pathUuid("schoolId"),
  receiptId: pathUuid("receiptId"),
});
export const schoolQuoteParamsSchema = z.object({ quoteId: pathUuid("quoteId") });
export const schoolInvoiceParamsSchema = z.object({ invoiceId: pathUuid("invoiceId") });
export const schoolReceiptParamsSchema = z.object({ receiptId: pathUuid("receiptId") });

export const quoteListQuerySchema = z.object({ status: quoteStatusSchema.optional() });

export const invoiceListQuerySchema = z.object({
  status: invoiceFilterSchema.default("all"),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

export const platformInvoiceListQuerySchema = invoiceListQuerySchema.extend({
  schoolId: uuid.optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PLATFORM_INVOICE_PAGE_MAX)
    .default(PLATFORM_INVOICE_PAGE_DEFAULT)
    .openapi({ description: "Invoices per page." }),
  cursor: z
    .string()
    .max(512)
    .optional()
    .openapi({ description: "The previous page's `nextCursor`, for the page after it." }),
});

// ---------------------------------------------------------------------------------------------------
// Price settings and bank details
// ---------------------------------------------------------------------------------------------------

const volumeBracketSchema = z
  .object({
    audience: nullableAudience(),
    minSeats: z.number().int().min(1).max(1_000_000),
    discountBps: z.number().int().min(0).max(10_000),
  })
  .openapi("LicenseVolumeBracket");

const durationDiscountSchema = z
  .object({
    minMonths: z.number().int().min(1).max(120),
    discountBps: z.number().int().min(0).max(10_000),
  })
  .openapi("LicenseDurationDiscount");

export const priceSettingsSchema = z
  .object({
    currencyCode,
    volumeBasis: volumeBasisSchema,
    volumeBrackets: z.array(volumeBracketSchema),
    durationDiscounts: z.array(durationDiscountSchema),
    updatedAt: z.string().datetime().nullable(),
  })
  .openapi("LicensePriceSettings");

export const priceSettingsListSchema = z
  .object({ settings: z.array(priceSettingsSchema) })
  .openapi("LicensePriceSettingsList");

export const priceSettingsBodySchema = z
  .object({
    volumeBasis: volumeBasisSchema,
    volumeBrackets: z.array(volumeBracketSchema).max(50),
    durationDiscounts: z.array(durationDiscountSchema).max(20),
  })
  .openapi("LicensePriceSettingsBody");

export const bankDetailsSchema = z
  .object({
    bankName: z.string().trim().min(1).max(200),
    accountName: z.string().trim().min(1).max(200),
    iban: z.string().regex(/^[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}$/),
    swift: z.string().regex(/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/),
    currencyCode,
  })
  .openapi("LicenseBankDetails");

export const bankDetailsResponseSchema = z
  .object({ bankDetails: bankDetailsSchema.nullable() })
  .openapi("LicenseBankDetailsResponse");

// ---------------------------------------------------------------------------------------------------
// The calculator's breakdown
// ---------------------------------------------------------------------------------------------------

const nextVolumeBracketSchema = z
  .object({
    minSeats: z.number().int(),
    discountBps: z.number().int(),
    seatsToAdd: z.number().int(),
    pricePerSeatMonthMinor: minor,
  })
  .openapi("LicenseNextVolumeBracket");

const seatLineSchema = z
  .object({
    kind: z.literal("seats"),
    audience: audienceSchema,
    tierCode: z.string(),
    tierName: z.string(),
    seats: z.number().int(),
    volumeSeats: z.number().int(),
    months: z.number().int(),
    prorateDays: z.number().int().nullable(),
    listPricePerSeatMonthMinor: minor,
    listAmountMinor: minor,
    volumeDiscountBps: z.number().int(),
    volumeDiscountMinor: minor,
    durationDiscountBps: z.number().int(),
    durationDiscountMinor: minor,
    amountMinor: minor,
    pricePerSeatMonthMinor: minor,
    savingsMinor: minor,
    nextVolumeBracket: nextVolumeBracketSchema.nullable(),
  })
  .openapi("LicensePriceSeatLine");

const creditLineSchema = z
  .object({
    kind: z.literal("overlap_credit"),
    reference: z.string(),
    description: z.string(),
    creditMinor: minor,
    amountMinor: minor,
  })
  .openapi("LicensePriceCreditLine");

const adjustmentLineSchema = z
  .object({ kind: z.literal("adjustment"), reason: z.string(), amountMinor: minor })
  .openapi("LicensePriceAdjustmentLine");

const priceLineSchema = z
  .discriminatedUnion("kind", [seatLineSchema, creditLineSchema, adjustmentLineSchema])
  .openapi("LicensePriceLine");

export const breakdownSchema = z
  .object({
    currencyCode: z.string(),
    months: z.number().int(),
    prorateDays: z.number().int().nullable(),
    lines: z.array(priceLineSchema),
    listTotalMinor: minor,
    discountTotalMinor: minor,
    seatsSubtotalMinor: minor,
    creditTotalMinor: minor,
    adjustmentMinor: minor,
    totalMinor: minor,
    savingsMinor: minor,
    savingsBps: z.number().int(),
  })
  .openapi("LicensePriceBreakdown");

// ---------------------------------------------------------------------------------------------------
// Quotes
// ---------------------------------------------------------------------------------------------------

const quoteAudienceInputSchema = z
  .object({ planId: uuid.nullable(), seats: z.number().int().min(0).max(100_000) })
  .openapi("LicenseQuoteAudienceInput");

const adjustmentSchema = z
  .object({
    amountMinor: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000),
    reason: z.string().trim().max(500),
  })
  .openapi("LicenseQuoteAdjustment");

const termsShape = {
  currencyCode: currencyCode.optional(),
  startsAt: z.string().datetime().optional(),
  months: z.number().int().min(1).max(120).optional(),
  includeFamilyPlus: z.boolean().optional(),
  student: quoteAudienceInputSchema.optional(),
  teacher: quoteAudienceInputSchema.optional(),
  parent: quoteAudienceInputSchema.optional(),
  includeOverlapCredits: z.boolean().optional(),
  adjustment: adjustmentSchema.nullable().optional(),
};

export const paymentPlanSchema = z.enum(PAYMENT_PLANS).openapi("LicensePaymentPlan", {
  description:
    "How the invoice is paid: in_full (one payment), monthly (one instalment per licence month, " +
    "due on the start date and the same day each following month), yearly (one instalment per " +
    "licence year, due on the start date and each anniversary, each year paying for its own " +
    "months), or custom (paymentSchedule).",
});

const scheduledInstalmentSchema = z
  .object({ position: z.number().int(), amountMinor: minor, dueDate: isoDate })
  .openapi("LicenseScheduledInstalment");

const customInstalmentSchema = z
  .object({ amountMinor: z.number().int().min(1), dueDate: isoDate })
  .openapi("LicenseCustomInstalment");

export const yearTotalSchema = z
  .object({
    year: z.number().int(),
    startDate: isoDate,
    endDate: isoDate.openapi({ description: "The day after the licence year's last day." }),
    months: z.number().int(),
    amountMinor: minor,
    payments: z.number().int(),
  })
  .openapi("LicenseYearTotal", {
    description:
      "What is paid in one licence year: the instalments falling due in it (one due before the " +
      "licence starts counts in year 1).",
  });

const termsChangeSchema = z
  .enum(["months", "start", "plan", "schedule"])
  .openapi("LicenseTermsChange");

const requestedTermsSchema = z
  .object({
    months: z.number().int().nullable(),
    startsOn: isoDate.nullable(),
    // Nullable, so inline (see the note at the top).
    paymentPlan: z.enum(PAYMENT_PLANS).nullable(),
    paymentProposal: z.array(proposedInstalmentSchema).nullable(),
  })
  .openapi("LicenseRequestedTerms");

const paymentTermsShape = {
  paymentPlan: paymentPlanSchema.optional(),
  paymentSchedule: z
    .array(customInstalmentSchema)
    .min(1)
    .max(MAX_CUSTOM_INSTALMENTS)
    .nullable()
    .optional()
    .openapi({
      description:
        "For a custom plan only: amounts adding up to the quote's total exactly, dates in order and " +
        "not before today. 422 LICENSE_PAYMENT_SCHEDULE_INVALID otherwise. On a replace, a custom " +
        "schedule must be sent again whenever the total changes.",
    }),
  termsChangeReason: z
    .string()
    .trim()
    .max(1000)
    .nullable()
    .optional()
    .openapi({
      description:
        "Why the quote's length, start date or payment plan differs from the school's request. " +
        "Required when it does (422 LICENSE_TERMS_CHANGE_REASON_REQUIRED); ignored when it does not.",
    }),
};

// The commitment the licence is signed with when the quote is accepted (a new licence or an
// extension; a seat increase keeps the licence's); defaults to the licence's, else full_year. No
// description here: one on an optional $ref breaks the Dart client generator.
const commitmentInput = licenseCommitmentSchema.optional();

export const quoteBodySchema = z
  .object({
    kind: quoteKindSchema,
    licenseId: uuid.nullable().optional(),
    changeRequestId: uuid
      .nullable()
      .optional()
      .openapi({
        description:
          "The school's open request this quote answers: what it asked for is shown on the quote, " +
          "its payment plan is the default, and accepting the quote resolves it. 404 when it is not " +
          "an open request of this school.",
      }),
    ...termsShape,
    ...paymentTermsShape,
    commitment: commitmentInput,
    notes: z.string().trim().min(1).max(2000).nullable().optional(),
  })
  .openapi("LicenseQuoteBody");

export const quoteReplaceBodySchema = z
  .object({
    ...termsShape,
    ...paymentTermsShape,
    commitment: commitmentInput,
    notes: z.string().trim().min(1).max(2000).nullable().optional(),
  })
  .openapi("LicenseQuoteReplaceBody");

export const calculateBodySchema = z
  .object({
    /** The school whose license and overlap credits to price with; omit for a list-price preview. */
    schoolId: uuid.optional(),
    kind: quoteKindSchema,
    licenseId: uuid.nullable().optional(),
    /** With `schoolId`: report where these terms depart from that request (`termsChanges`). */
    changeRequestId: uuid.nullable().optional(),
    ...termsShape,
    ...paymentTermsShape,
  })
  .openapi("LicenseQuoteCalculateBody");

const quoteAudienceSchema = z
  .object({ audience: audienceSchema, planId: uuid.nullable(), seats: z.number().int() })
  .openapi("LicenseQuoteAudience");

export const calculationSchema = z
  .object({
    kind: quoteKindSchema,
    licenseId: uuid.nullable(),
    currencyCode: z.string(),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    months: z.number().int(),
    prorateDays: z.number().int().nullable(),
    includeFamilyPlus: z.boolean(),
    audiences: z.array(quoteAudienceSchema),
    breakdown: breakdownSchema,
    paymentPlan: paymentPlanSchema,
    schedulePreview: z.array(scheduledInstalmentSchema).openapi({
      description: "The instalments if accepted today; empty while the custom schedule has errors.",
    }),
    scheduleErrors: z
      .array(
        z.enum([
          "empty",
          "too_many",
          "invalid_date",
          "non_positive",
          "not_ascending",
          "sum_mismatch",
          "in_past",
        ]),
      )
      .openapi({
        description: "What is wrong with a custom schedule; empty when it can be saved.",
      }),
    yearTotals: z.array(yearTotalSchema),
    termsChanges: z.array(termsChangeSchema).openapi({
      description:
        "With `changeRequestId`: where these terms depart from the school's request (each needs " +
        "`termsChangeReason` when saved). Empty otherwise.",
    }),
  })
  .openapi("LicenseQuoteCalculation");

export const quoteSchema = z
  .object({
    id: uuid,
    schoolId: uuid,
    kind: quoteKindSchema,
    licenseId: uuid.nullable(),
    status: quoteStatusSchema,
    currencyCode: z.string(),
    minorUnit: z.number().int(),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    months: z.number().int(),
    prorateDays: z.number().int().nullable(),
    includeFamilyPlus: z.boolean(),
    audiences: z.array(quoteAudienceSchema),
    adjustmentMinor: minor,
    adjustmentReason: z.string().nullable(),
    listTotalMinor: minor,
    discountTotalMinor: minor,
    creditTotalMinor: minor,
    totalMinor: minor,
    breakdown: breakdownSchema,
    pricedAt: z.string().datetime(),
    validUntil: z.string().datetime(),
    notes: z.string().nullable(),
    paymentPlan: paymentPlanSchema,
    paymentSchedule: z.array(customInstalmentSchema).nullable(),
    commitment: licenseCommitmentSchema,
    schedulePreview: z.array(scheduledInstalmentSchema).openapi({
      description:
        "The instalments the invoice would have if the quote were accepted today; the invoice " +
        "carries the real ones.",
    }),
    yearTotals: z.array(yearTotalSchema),
    changeRequestId: uuid.nullable(),
    requestedTerms: requestedTermsSchema.nullable(),
    termsChanges: z.array(termsChangeSchema),
    termsChangeReason: z.string().nullable(),
    createdBy: uuid,
    sentAt: z.string().datetime().nullable(),
    acceptedAt: z.string().datetime().nullable(),
    acceptedBy: uuid.nullable(),
    acceptedByPlatform: z.boolean().nullable(),
    closedAt: z.string().datetime().nullable(),
    declinedAt: z.string().datetime().nullable(),
    declinedBy: uuid.nullable(),
    declineReason: z.string().nullable().openapi({
      description: "The school's optional reason, when it declined the quote.",
    }),
    invoiceId: uuid.nullable(),
    createdAt: z.string().datetime(),
  })
  .openapi("LicenseQuote");

export const declineQuoteBodySchema = z
  .object({
    reason: z.string().trim().max(1000).nullable().optional().openapi({
      description: "Why the school declines, for the super admin. Optional.",
    }),
  })
  .openapi("DeclineLicenseQuoteBody");

export const quoteListSchema = z
  .object({ quotes: z.array(quoteSchema) })
  .openapi("LicenseQuoteList");

// ---------------------------------------------------------------------------------------------------
// Invoices, payments, receipts
// ---------------------------------------------------------------------------------------------------

export const instalmentSchema = z
  .object({
    id: uuid,
    position: z.number().int(),
    amountMinor: minor,
    paidMinor: minor,
    balanceMinor: minor,
    dueDate: isoDate,
    status: z.enum(["due", "partially_paid", "paid"]),
    overdue: z.boolean(),
    overdueAt: z.string().datetime().nullable(),
    current: z.boolean().openapi({
      description:
        "The instalment to pay now: the earliest not fully paid, while the invoice is open.",
    }),
    paymentLink: z.string().url().nullable(),
    aiStopDate: isoDate.openapi({
      description:
        "The day (UTC) the licence's AI stops if this instalment is still unpaid: 30 days after " +
        "its due date. Paying it (or the super admin recording the transfer) resumes the AI.",
    }),
  })
  .openapi("LicenseInvoiceInstalment");

const invoiceShape = {
  id: uuid,
  schoolId: uuid,
  licenseId: uuid,
  quoteId: uuid.nullable(),
  number: z.string(),
  paymentReference: z.string(),
  currencyCode: z.string(),
  minorUnit: z.number().int(),
  issueDate: isoDate,
  dueDate: isoDate,
  subtotalMinor: minor,
  creditTotalMinor: minor,
  adjustmentMinor: minor,
  totalMinor: minor,
  paidMinor: minor,
  balanceMinor: minor,
  status: invoiceStatusSchema,
  overdueAt: z.string().datetime().nullable(),
  voidedAt: z.string().datetime().nullable(),
  voidReason: z.string().nullable(),
  paymentPlan: paymentPlanSchema,
  kind: z.enum(["licence", "ai_statement"]).openapi("LicenseInvoiceKind", {
    description: "licence: seats and terms; ai_statement: a Student AI monthly statement (000251).",
  }),
  paymentLink: z
    .string()
    .url()
    .nullable()
    .openapi({
      description:
        "The online payment link (Revolut) of the instalment to pay now, while the invoice can still " +
        "be paid; null when it has none or the invoice is paid or void. A payment made through it " +
        "is still recorded by Studafy. Every instalment's own link is in the detail's instalments.",
    }),
  createdAt: z.string().datetime(),
};

export const invoiceSchema = z.object(invoiceShape).openapi("LicenseInvoice");

export const invoiceListItemSchema = z
  .object({ ...invoiceShape, overdue: z.boolean() })
  .openapi("LicenseInvoiceListItem");

export const invoiceListSchema = z
  .object({ invoices: z.array(invoiceListItemSchema), status: invoiceFilterSchema })
  .openapi("LicenseInvoiceList");

export const platformInvoiceListSchema = z
  .object({
    invoices: z.array(
      z
        .object({ ...invoiceShape, overdue: z.boolean(), schoolName: z.string() })
        .openapi("PlatformLicenseInvoiceListItem"),
    ),
    status: invoiceFilterSchema,
    nextCursor: z.string().nullable().openapi({
      description: "Pass as `cursor` to read the next page; null when this is the last page.",
    }),
  })
  .openapi("PlatformLicenseInvoiceList");

const invoiceLineSchema = z
  .object({
    position: z.number().int(),
    kind: z
      .enum(["seats", "overlap_credit", "adjustment", "ai_share_credit", "student_ai_months"])
      .openapi("LicenseInvoiceLineKind"),
    description: z.string(),
    audience: nullableAudience(),
    planId: uuid.nullable(),
    seats: z.number().int().nullable(),
    months: z.number().int().nullable(),
    prorateDays: z.number().int().nullable(),
    listPricePerSeatMonthMinor: minor.nullable(),
    listAmountMinor: minor.nullable(),
    volumeDiscountBps: z.number().int().nullable(),
    volumeDiscountMinor: minor.nullable(),
    durationDiscountBps: z.number().int().nullable(),
    durationDiscountMinor: minor.nullable(),
    amountMinor: minor,
    overlapId: uuid.nullable(),
  })
  .openapi("LicenseInvoiceLine");

export const paymentSchema = z
  .object({
    id: uuid,
    invoiceId: uuid,
    amountMinor: minor,
    currencyCode: z.string(),
    receivedAt: z.string().datetime(),
    bankReference: z.string(),
    method: z.literal("bank_transfer"),
    hasReceiptFile: z.boolean(),
    note: z.string().nullable(),
    recordedBy: uuid,
    voidedAt: z.string().datetime().nullable(),
    voidReason: z.string().nullable(),
    createdAt: z.string().datetime(),
  })
  .openapi("LicensePayment");

const receiptShape = {
  id: uuid,
  invoiceId: uuid,
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  note: z.string().nullable(),
  uploadedBy: uuid,
  status: receiptStatusSchema,
  paymentId: uuid.nullable(),
  matchedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
};

export const receiptSchema = z.object(receiptShape).openapi("LicensePaymentReceipt");

export const invoiceDetailSchema = z
  .object({
    ...invoiceShape,
    overdue: z.boolean(),
    instalments: z.array(instalmentSchema),
    yearTotals: z.array(yearTotalSchema).openapi({
      description:
        "What is paid in each licence year, from the instalments; empty for an invoice with no quote.",
    }),
    aiStopped: z.boolean().openapi({
      description:
        "The invoice's licence is suspended because an instalment was unpaid 30 days after its due " +
        "date: its AI seats work again once that is paid.",
    }),
    lines: z.array(invoiceLineSchema),
    payments: z.array(paymentSchema),
    receipts: z.array(receiptSchema),
    bankDetails: bankDetailsSchema.nullable(),
  })
  .openapi("LicenseInvoiceDetail");

const renewalStopSchema = z
  .object({ overlapId: uuid, status: z.enum(["done", "failed"]), error: z.string().optional() })
  .openapi("LicenseBillingRenewalStop");

export const acceptQuoteResponseSchema = z
  .object({ quote: quoteSchema, invoice: invoiceSchema, renewalStops: z.array(renewalStopSchema) })
  .openapi("LicenseQuoteAcceptance");

export const voidBodySchema = z.object({ reason }).openapi("LicenseVoidBody");

export const paymentLinkBodySchema = z
  .object({
    url: z
      .string()
      .min(1)
      .max(LICENSE_PAYMENT_LINK_MAX_LENGTH)
      .openapi({
        description:
          "An https payment link on an allowed provider host (revolut.com, revolut.me or a " +
          "subdomain). Anything else: 422 LICENSE_PAYMENT_LINK_INVALID.",
      }),
  })
  .openapi("LicensePaymentLinkBody");

export const activateEarlyBodySchema = z
  .object({ dueDate: isoDate })
  .openapi("LicenseActivateEarlyBody");

export const activateEarlyResponseSchema = z
  .object({
    invoice: invoiceSchema,
    licenseActivated: z.boolean(),
    renewalStops: z.array(renewalStopSchema),
  })
  .openapi("LicenseActivateEarlyResult");

export const recordPaymentBodySchema = z
  .object({
    amountMinor: z.number().int().positive().max(1_000_000_000_000),
    receivedAt: z.string().datetime(),
    bankReference: z.string().trim().min(1).max(100),
    note: z.string().trim().min(1).max(1000).nullable().optional(),
    receiptId: uuid.nullable().optional(),
    /** A temp key from POST .../license-payments/upload-url, promoted when the payment is saved. */
    receiptStorageKey: z.string().min(1).max(1024).nullable().optional(),
  })
  .openapi("LicenseRecordPaymentBody");

export const paymentResultSchema = z
  .object({
    payment: paymentSchema,
    invoice: invoiceSchema,
    licenseActivated: z.boolean(),
    licenseResumed: z.boolean().openapi({
      description:
        "The payment settled every instalment that was 30 days past due, so the licence's AI, " +
        "stopped for non-payment, is active again.",
    }),
    renewalStops: z.array(renewalStopSchema),
  })
  .openapi("LicensePaymentResult");

export const voidPaymentResultSchema = z
  .object({ payment: paymentSchema, invoice: invoiceSchema })
  .openapi("LicensePaymentVoidResult");

export const paymentListSchema = z
  .object({ payments: z.array(paymentSchema) })
  .openapi("LicensePaymentList");

export const receiptUploadBodySchema = z
  .object({
    /** A temp key from POST /api/storage/upload-url with content_class "license.receipt". */
    storageKey: z.string().min(1).max(1024),
    note: z.string().trim().min(1).max(1000).nullable().optional(),
  })
  .openapi("LicenseReceiptUploadBody");

export const matchReceiptBodySchema = z
  .object({ paymentId: uuid })
  .openapi("LicenseReceiptMatchBody");

export const pendingReceiptListSchema = z
  .object({
    receipts: z.array(
      z
        .object({
          ...receiptShape,
          schoolId: uuid,
          schoolName: z.string(),
          invoiceNumber: z.string(),
          invoiceBalanceMinor: minor,
          currencyCode: z.string(),
        })
        .openapi("LicensePendingReceipt"),
    ),
  })
  .openapi("LicensePendingReceiptList");

export const uploadUrlBodySchema = z
  .object({
    fileName: z.string().min(1).max(255),
    contentType: z.string().min(1).max(100),
    sizeBytes: z.number().int().positive(),
  })
  .openapi("LicenseUploadUrlBody");

export const uploadUrlSchema = z
  .object({ storageKey: z.string(), uploadUrl: z.string(), expiresAt: z.string().datetime() })
  .openapi("LicenseUploadUrl");

export const fileUrlSchema = z
  .object({ url: z.string(), expiresAt: z.string().datetime() })
  .openapi("LicenseFileUrl");

export const financeOverviewSchema = z
  .object({
    totals: z.array(
      z
        .object({
          currencyCode: z.string(),
          minorUnit: z.number().int(),
          receivedThisMonthMinor: minor,
          outstandingMinor: minor,
          overdueMinor: minor,
          unpaidInvoices: z.number().int(),
          overdueInvoices: z.number().int(),
        })
        .openapi("LicenseFinanceTotals"),
    ),
    pendingReceipts: z.number().int(),
  })
  .openapi("LicenseFinanceOverview");
