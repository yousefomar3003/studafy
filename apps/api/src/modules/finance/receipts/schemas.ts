import { z } from "@hono/zod-openapi";

export const invoicePdfParamSchema = z
  .object({
    invoiceId: z
      .string()
      .trim()
      .min(1)
      .max(140)
      .openapi({
        param: { name: "invoiceId", in: "path" },
        description:
          "Either the Studafy UUID (app.invoice_cache) or the ERPNext Sales Invoice docname.",
      }),
  })
  .openapi("FinanceInvoicePdfParam");
