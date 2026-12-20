import { z } from "@hono/zod-openapi";
import { uuidSchema } from "@studafy/shared-schemas";

const supplierNameSchema = z.string().trim().min(1).max(140).openapi({
  description: "The supplier's name, in Arabic or English, as it should appear on bills.",
});

const taxIdSchema = z.string().trim().max(40).nullable().optional().openapi({
  description:
    "The supplier's tax number (Jordan: الرقم الضريبي), when the school has it. Empty clears it.",
});

export const supplierIdParamSchema = z.object({
  supplierId: uuidSchema.openapi({ param: { name: "supplierId", in: "path" } }),
});

export const supplierListQuerySchema = z
  .object({
    include_disabled: z
      .enum(["true", "false"])
      .optional()
      .transform((value) => value === "true")
      .openapi({ description: "Also list disabled suppliers (a bill cannot name them)." }),
  })
  .openapi("FinanceSupplierListQuery");

export const supplierSchema = z
  .object({
    id: uuidSchema,
    erpnext_name: z.string().openapi({
      description: "ERPNext Supplier docname: what a supplier bill's `vendor` names.",
    }),
    supplier_name: z.string(),
    tax_id: z.string().nullable(),
    disabled: z.boolean(),
  })
  .openapi("FinanceSupplier");

export const supplierListSchema = z
  .object({ suppliers: z.array(supplierSchema) })
  .openapi("FinanceSupplierList");

export const createSupplierBodySchema = z
  .object({ supplier_name: supplierNameSchema, tax_id: taxIdSchema })
  .openapi("FinanceCreateSupplierBody");

export const updateSupplierBodySchema = z
  .object({
    supplier_name: supplierNameSchema.optional(),
    tax_id: taxIdSchema,
    disabled: z.boolean().optional().openapi({
      description: "A disabled supplier stays on its bills but is not offered for new ones.",
    }),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "No fields to update" })
  .openapi("FinanceUpdateSupplierBody");
