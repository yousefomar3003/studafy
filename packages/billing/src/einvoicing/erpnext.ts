/**
 * An ERPNext Sales Invoice (or a return, ERPNext's credit note) as an e-invoice document.
 *
 * The amounts are ERPNext's, to the fils: what the family was billed is what the authority is told.
 * The tax treatment comes from the school's sales tax settings (000178), which are also what put the
 * tax on the invoice: with tax off the school reports as an income taxpayer (no tax elements); with
 * it on, as a general sales taxpayer, each line at the invoice's rate, or exempt/zero-rated when its
 * fee category is one of the settings' exempt categories (ERPNext zero-rates those lines with an
 * item tax rate of 0). A document whose amounts do not add up to ERPNext's totals is not built.
 */

import type {
  EInvoiceBuyer,
  EInvoiceDocument,
  EInvoiceKind,
  EInvoiceLine,
  EInvoiceTaxCategory,
} from "./types";

export interface ErpNextEInvoiceItem {
  idx?: number | null;
  name?: string | null;
  item_code?: string | null;
  item_name?: string | null;
  qty?: number | null;
  rate?: number | null;
  amount?: number | null;
  net_amount?: number | null;
  distributed_discount_amount?: number | null;
  item_tax_rate?: string | null;
  /** On a return: the original invoice's item row. */
  sales_invoice_item?: string | null;
}

export interface ErpNextEInvoiceTax {
  charge_type?: string | null;
  account_head?: string | null;
  rate?: number | null;
  included_in_print_rate?: number | null;
}

export interface ErpNextEInvoiceSource {
  name?: string | null;
  customer_name?: string | null;
  posting_date?: string | null;
  currency?: string | null;
  grand_total?: number | null;
  rounded_total?: number | null;
  total_taxes_and_charges?: number | null;
  is_return?: number | null;
  return_against?: string | null;
  remarks?: string | null;
  items?: ErpNextEInvoiceItem[] | null;
  taxes?: ErpNextEInvoiceTax[] | null;
}

export interface EInvoiceTaxTreatment {
  /** The school's sales tax settings are on. */
  taxEnabled: boolean;
  exemptFeeCategories: readonly string[];
  /** How exempt categories are reported: Z exempt or O zero-rated. */
  exemptCategoryCode: "Z" | "O";
}

export interface EInvoiceFromErpNextParams {
  invoice: ErpNextEInvoiceSource;
  number: string;
  uuid: string;
  icv: number;
  minorUnit: number;
  tax: EInvoiceTaxTreatment;
  buyer: EInvoiceBuyer;
  /** A credit note's original: its e-invoice identity and items (for the line numbers). */
  original?: {
    number: string;
    uuid: string;
    totalMinor: bigint;
    items: ErpNextEInvoiceItem[];
  } | null;
  /** A credit note's reason; defaults to ERPNext's remarks. */
  reason?: string | null;
}

/** JoFotara's cbc:ID: the ERPNext name, '/' replaced as Odoo does. */
export function einvoiceNumberOf(docname: string): string {
  return docname.replace(/\//g, "_");
}

function minor(value: number | null | undefined, minorUnit: number): bigint {
  const amount = Math.abs(Number(value ?? 0));
  if (!Number.isFinite(amount)) return 0n;
  return BigInt(Math.round(amount * 10 ** minorUnit));
}

/** The item's own tax rate when ERPNext set one for the account (0 for an exempt line). */
function itemRate(item: ErpNextEInvoiceItem, account: string | null | undefined): number | null {
  if (!item.item_tax_rate || !account) return null;
  try {
    const rates = JSON.parse(item.item_tax_rate) as Record<string, number>;
    return account in rates ? Number(rates[account]) : null;
  } catch {
    return null;
  }
}

/** The document, or the problems that stop it being built. */
export function einvoiceFromErpNext(
  params: EInvoiceFromErpNextParams,
): { document: EInvoiceDocument; problems: string[] } | { document: null; problems: string[] } {
  const { invoice, minorUnit, tax } = params;
  const problems: string[] = [];
  const kind: EInvoiceKind = Number(invoice.is_return ?? 0) === 1 ? "credit_note" : "invoice";
  const items = invoice.items ?? [];
  if (items.length === 0) problems.push("The invoice has no lines");
  if (kind === "credit_note" && !params.original) {
    problems.push("A credit note's original invoice has not been e-invoiced");
  }

  const taxRows = (invoice.taxes ?? []).filter((row) => Number(row.rate ?? 0) !== 0);
  if (taxRows.some((row) => row.charge_type && row.charge_type !== "On Net Total")) {
    problems.push("Only 'On Net Total' tax rows can be e-invoiced");
  }
  const inclusive = taxRows.some((row) => Number(row.included_in_print_rate ?? 0) === 1);
  const erpTaxMinor = minor(invoice.total_taxes_and_charges, minorUnit);
  if (!tax.taxEnabled && erpTaxMinor > 0n) {
    problems.push("The invoice charges tax but the school's sales tax settings are off");
  }
  const exempt = new Set(tax.exemptFeeCategories);
  const originalIdx = new Map<string, number>();
  for (const item of params.original?.items ?? []) {
    if (item.name && item.idx) originalIdx.set(item.name, item.idx);
  }

  const lines: EInvoiceLine[] = items.map((item, index) => {
    const net = minor(item.net_amount ?? item.amount, minorUnit);
    const discount = inclusive
      ? minor(item.distributed_discount_amount, minorUnit)
      : (() => {
          const gross = minor(item.amount, minorUnit);
          return gross > net ? gross - net : 0n;
        })();
    const gross = net + discount;
    let quantity = Math.abs(Number(item.qty ?? 1)) || 1;
    let unitPrice = gross;
    if (Number.isInteger(quantity) && gross % BigInt(quantity) === 0n) {
      unitPrice = gross / BigInt(quantity);
    } else {
      quantity = 1;
    }

    let percent = 0;
    if (tax.taxEnabled && !exempt.has(item.item_code ?? "")) {
      percent = taxRows.reduce((sum, row) => {
        const own = itemRate(item, row.account_head);
        return sum + (own ?? Number(row.rate ?? 0));
      }, 0);
    }
    const category: EInvoiceTaxCategory = percent > 0 ? "S" : tax.exemptCategoryCode;
    const taxMinor =
      percent > 0 ? (net * BigInt(Math.round(percent * 1000)) + 50_000n) / 100_000n : 0n;

    const id =
      kind === "credit_note" && item.sales_invoice_item
        ? (originalIdx.get(item.sales_invoice_item) ?? index + 1)
        : (item.idx ?? index + 1);
    return {
      id,
      name: (item.item_name || item.item_code || "Fee").trim(),
      quantity,
      unitPriceMinor: unitPrice,
      discountMinor: discount,
      taxCategory: category,
      taxPercent: percent,
      taxMinor,
    };
  });

  // ERPNext rounds tax on the total; the lines' own rounding may differ from it by a fils or so.
  // The difference goes to the largest taxed line, so the document says what the family was billed.
  if (tax.taxEnabled) {
    const lineTax = lines.reduce((sum, line) => sum + line.taxMinor, 0n);
    const difference = erpTaxMinor - lineTax;
    const taxedLines = lines.filter((line) => line.taxCategory === "S");
    const allowed = BigInt(taxedLines.length);
    if (difference !== 0n) {
      if (taxedLines.length === 0 || difference > allowed || -difference > allowed) {
        problems.push("The invoice's tax does not match its lines at the tax settings' rates");
      } else {
        const largest = taxedLines.reduce((a, b) => (b.taxMinor > a.taxMinor ? b : a));
        largest.taxMinor += difference;
      }
    }
  }

  const payable = lines.reduce((sum, line) => {
    const gross = BigInt(Math.round(line.quantity * Number(line.unitPriceMinor)));
    return sum + gross - line.discountMinor + (tax.taxEnabled ? line.taxMinor : 0n);
  }, 0n);
  const rounded = minor(invoice.rounded_total, minorUnit);
  const erpTotal = rounded > 0n ? rounded : minor(invoice.grand_total, minorUnit);
  if (payable !== erpTotal) {
    problems.push(
      `The lines add up to ${payable} but ERPNext's total is ${erpTotal} (minor units); rounded totals cannot be e-invoiced`,
    );
  }
  if (!invoice.posting_date) problems.push("The invoice has no posting date");

  if (problems.length > 0) return { document: null, problems };
  return {
    document: {
      kind,
      number: params.number,
      uuid: params.uuid,
      icv: params.icv,
      issueDate: invoice.posting_date!,
      currency: (invoice.currency ?? "JOD").toUpperCase(),
      minorUnit,
      note: null,
      buyer: params.buyer,
      lines,
      original: params.original
        ? {
            number: params.original.number,
            uuid: params.original.uuid,
            totalMinor: params.original.totalMinor,
          }
        : null,
      reason:
        kind === "credit_note"
          ? (params.reason ?? invoice.remarks ?? "Credit note").trim() || "Credit note"
          : null,
    },
    problems: [],
  };
}

/** A phone number as JoFotara takes it: digits only, 9 to 15 of them; otherwise none. */
export function einvoicePhone(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 9 && digits.length <= 15 ? digits : null;
}
