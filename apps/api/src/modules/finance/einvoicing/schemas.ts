import { z } from "@hono/zod-openapi";
import { dateSchema, dateTimeSchema, uuidSchema } from "@studafy/shared-schemas";

const digits = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^\d{1,20}$/, `${label} must be digits`);

export const einvoiceStatusSchema = z
  .enum(["pending", "submitted", "accepted", "validated", "failed"])
  .openapi("FinanceEInvoiceStatus", {
    description:
      "`pending` to send; `submitted` sent with no answer yet (resent automatically); `accepted` by " +
      "the tax authority; `validated` built and checked in dry run, not sent; `failed` with the reason.",
  });

export const einvoicingSettingsSchema = z
  .object({
    configured: z.boolean().openapi({ description: "False until a school admin first saves." }),
    is_enabled: z.boolean().openapi({ description: "Off by default." }),
    provider: z.enum(["jofotara"]).openapi({ description: "Jordan's JoFotara (ISTD)." }),
    environment: z.enum(["dry_run", "production"]).openapi({
      description:
        "`dry_run` builds and checks each document without sending it; `production` submits it. " +
        "JoFotara has no sandbox: every accepted production document is a real fiscal invoice.",
    }),
    taxpayer_tin: z.string().nullable(),
    income_source_sequence: z.string().nullable(),
    registration_name: z.string().nullable(),
    payment_method: z.enum(["receivable", "cash"]),
    exempt_category_code: z.enum(["Z", "O"]).openapi({
      description:
        "How the tax settings' exempt fee categories are reported: Z exempt, O zero-rated.",
    }),
    tax_track: z.enum(["income", "general_sales"]).openapi({
      description:
        "From the sales tax settings: tax off reports as an income taxpayer (no tax), on as a " +
        "general sales taxpayer.",
    }),
    client_id_set: z.boolean(),
    client_id_mask: z.string().nullable().openapi({ description: "Never the value itself." }),
    secret_key_set: z.boolean(),
    secret_key_mask: z.string().nullable().openapi({ description: "Never the value itself." }),
    enabled_from: dateSchema.nullable().openapi({
      description: "Invoices dated on or after this day are e-invoiced.",
    }),
    updated_by: uuidSchema.nullable(),
    updated_at: dateTimeSchema.nullable(),
  })
  .openapi("FinanceEInvoicingSettings");

export const updateEInvoicingSettingsBodySchema = z
  .object({
    is_enabled: z.boolean(),
    environment: z.enum(["dry_run", "production"]).default("dry_run"),
    taxpayer_tin: digits("The TIN").nullable().default(null),
    income_source_sequence: digits("The income source sequence").nullable().default(null),
    registration_name: z.string().trim().min(1).max(200).nullable().default(null),
    payment_method: z.enum(["receivable", "cash"]).default("receivable"),
    exempt_category_code: z.enum(["Z", "O"]).default("Z"),
    client_id: z.string().trim().min(1).max(200).optional().openapi({
      description: "Write only. Omit to keep the stored one.",
    }),
    secret_key: z.string().trim().min(1).max(500).optional().openapi({
      description: "Write only. Omit to keep the stored one.",
    }),
    clear_credentials: z.boolean().default(false).openapi({
      description: "Forget the stored Client-Id and Secret-Key.",
    }),
  })
  .refine(
    (body) =>
      !body.is_enabled ||
      (body.taxpayer_tin !== null &&
        body.income_source_sequence !== null &&
        body.registration_name !== null),
    {
      message:
        "The TIN, income source sequence and registered name are required to turn e-invoicing on",
      path: ["taxpayer_tin"],
    },
  )
  .openapi("FinanceUpdateEInvoicingSettingsBody");

export const einvoicingConnectionCheckSchema = z
  .object({
    status: z.enum(["ok", "credentials_refused", "unreachable", "inconclusive", "unsupported"]),
    detail: z.string(),
  })
  .openapi("FinanceEInvoicingConnectionCheck");

export const einvoiceDocumentSchema = z
  .object({
    id: uuidSchema,
    erpnext_docname: z.string(),
    document_kind: z.enum(["invoice", "credit_note"]),
    original_docname: z.string().nullable(),
    student_id: uuidSchema.nullable(),
    student_name: z.string().nullable(),
    status: einvoiceStatusSchema,
    invoice_number: z.string(),
    document_uuid: uuidSchema,
    icv: z.number().int().nullable(),
    attempts: z.number().int(),
    next_attempt_at: dateTimeSchema.nullable(),
    last_attempt_at: dateTimeSchema.nullable(),
    last_error: z.string().nullable(),
    government_uuid: z.string().nullable(),
    qr_payload: z
      .string()
      .nullable()
      .openapi({ description: "Print as a QR code on the invoice." }),
    accepted_at: dateTimeSchema.nullable(),
    created_at: dateTimeSchema,
  })
  .openapi("FinanceEInvoiceDocument");

export const einvoiceDocumentQuerySchema = z.object({
  status: einvoiceStatusSchema.optional(),
  erpnext_docname: z.string().trim().min(1).max(140).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const einvoiceStatusCountSchema = z
  .object({ status: einvoiceStatusSchema, count: z.number().int() })
  .openapi("FinanceEInvoiceStatusCount");

export const einvoiceDocumentListSchema = z
  .object({
    data: z.array(einvoiceDocumentSchema),
    total: z.number().int(),
    counts: z.array(einvoiceStatusCountSchema).openapi({ description: "Documents per status." }),
  })
  .openapi("FinanceEInvoiceDocumentList");

export const einvoiceDocumentIdParamSchema = z.object({
  documentId: uuidSchema.openapi({ param: { name: "documentId", in: "path" } }),
});

export type EInvoicingSettings = z.infer<typeof einvoicingSettingsSchema>;
export type UpdateEInvoicingSettingsBody = z.infer<typeof updateEInvoicingSettingsBodySchema>;
export type EInvoiceDocumentView = z.infer<typeof einvoiceDocumentSchema>;
export type EInvoiceDocumentQuery = z.infer<typeof einvoiceDocumentQuerySchema>;
export type EInvoiceDocumentList = z.infer<typeof einvoiceDocumentListSchema>;
