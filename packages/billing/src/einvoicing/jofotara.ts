/**
 * Jordan's national e-invoicing system, JoFotara (ISTD, "نظام الفوترة الوطني الأردني").
 *
 * Built from ISTD's "Technical Guide on Integration with JoFotara through the API" v1.4 (approved
 * 1 Dec 2023) and its 2024 technical appendix, cross-checked against Odoo's l10n_jo_edi module (its
 * expected-XML test fixtures are the samples this module's tests check against). The sources, and
 * the points where they disagree, are in docs/runbooks/finance-einvoicing.md.
 *
 * - **Document.** UBL 2.1 `Invoice` (credit notes too: type 381, never a UBL `CreditNote`), profile
 *   `reporting:1.0`, no signature (ISTD signs and returns it). Every amount carries the literal
 *   `currencyID="JO"`, as in all of ISTD's examples. Amounts are written with 3 decimals (JOD's
 *   fils) and every total is an exact sum of the values written, since the service checks them.
 * - **Type code `name`.** Three digits: scope (0 local), payment (1 cash, 2 receivable), taxpayer
 *   track (1 income, i.e. not registered for sales tax; 2 general sales tax). A credit note takes
 *   its original's.
 * - **Tax.** The income track carries no tax elements at all. The general sales track carries a
 *   TaxTotal per line (category S with the rate, or Z exempt / O zero-rated at 0%) and the document's
 *   total tax; a general sales credit note also lists a TaxSubtotal per rate and a PrepaidAmount.
 * - **Transport.** `POST https://backend.jofotara.gov.jo/core/invoices/` with `Client-Id` and
 *   `Secret-Key` headers and `{"invoice": "<base64 XML>"}`. The answer's EINV_STATUS decides:
 *   SUBMITTED and ALREADY_SUBMITTED (the same ID+UUID again, which returns the original QR) are
 *   accepted; NOT_SUBMITTED is a rejection with EINV_RESULTS.ERRORS. There is no sandbox: every
 *   accepted submission is a real fiscal invoice.
 */

import { escapeXml, child, children, parseXml, textAt, type XmlElement } from "./xml";

import type {
  ConnectionCheck,
  EInvoiceCredentials,
  EInvoiceDocument,
  EInvoiceIssuer,
  EInvoiceOutcome,
  EInvoicingProvider,
  SubmitOptions,
} from "./types";

export const JOFOTARA_SUBMIT_URL = "https://backend.jofotara.gov.jo/core/invoices/";

/** The rates ISTD accepts for category S (guide v1.4 p.41). */
export const JOFOTARA_STANDARD_RATES: readonly number[] = [1, 2, 3, 4, 5, 7, 8, 10, 16];

const NAMESPACES =
  'xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" ' +
  'xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" ' +
  'xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" ' +
  'xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"';

const AMOUNT_DECIMALS = 3;
const DEFAULT_TIMEOUT_MS = 50_000;

/** The `name` of cbc:InvoiceTypeCode: local scope, payment method, taxpayer track. */
export function jofotaraTypeName(issuer: EInvoiceIssuer): string {
  const payment = issuer.paymentMethod === "cash" ? "1" : "2";
  const track = issuer.track === "income" ? "1" : "2";
  return `0${payment}${track}`;
}

/** Minor units written with at least 3 decimals: 1234567 fils -> "1234.567". */
export function formatAmount(minor: bigint, minorUnit: number): string {
  const decimals = Math.max(AMOUNT_DECIMALS, minorUnit);
  const scaled = minor * 10n ** BigInt(decimals - minorUnit);
  const negative = scaled < 0n;
  const digits = (negative ? -scaled : scaled).toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals);
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? `${value}.0` : String(value);
}

function amount(name: string, minor: bigint, minorUnit: number): string {
  return `<cbc:${name} currencyID="JO">${formatAmount(minor, minorUnit)}</cbc:${name}>`;
}

function taxCategory(category: string, percent: number): string {
  return (
    "<cac:TaxCategory>" +
    `<cbc:ID schemeAgencyID="6" schemeID="UN/ECE 5305">${category}</cbc:ID>` +
    `<cbc:Percent>${formatNumber(percent)}</cbc:Percent>` +
    '<cac:TaxScheme><cbc:ID schemeAgencyID="6" schemeID="UN/ECE 5153">VAT</cbc:ID></cac:TaxScheme>' +
    "</cac:TaxCategory>"
  );
}

function lineNetMinor(line: EInvoiceDocument["lines"][number]): bigint {
  return grossMinor(line) - line.discountMinor;
}

function grossMinor(line: EInvoiceDocument["lines"][number]): bigint {
  return BigInt(Math.round(line.quantity * Number(line.unitPriceMinor)));
}

/** The document's totals, as written. */
export function jofotaraTotals(document: EInvoiceDocument, issuer: EInvoiceIssuer) {
  const taxed = issuer.track === "general_sales";
  const exclusive = document.lines.reduce((sum, line) => sum + grossMinor(line), 0n);
  const allowance = document.lines.reduce((sum, line) => sum + line.discountMinor, 0n);
  const tax = taxed ? document.lines.reduce((sum, line) => sum + line.taxMinor, 0n) : 0n;
  const inclusive = exclusive - allowance + tax;
  return { exclusive, allowance, tax, inclusive, payable: inclusive };
}

/** The UBL 2.1 XML JoFotara takes for one document. */
export function buildJoFotaraXml(document: EInvoiceDocument, issuer: EInvoiceIssuer): string {
  const unit = document.minorUnit;
  const taxed = issuer.track === "general_sales";
  const credit = document.kind === "credit_note";
  const totals = jofotaraTotals(document, issuer);
  const buyer = document.buyer;
  const parts: string[] = [];

  parts.push('<?xml version="1.0" encoding="UTF-8"?>');
  // ISTD asks for the opening tag on one line.
  parts.push(`<Invoice ${NAMESPACES}>`);
  parts.push("<cbc:ProfileID>reporting:1.0</cbc:ProfileID>");
  parts.push(`<cbc:ID>${escapeXml(document.number)}</cbc:ID>`);
  parts.push(`<cbc:UUID>${escapeXml(document.uuid)}</cbc:UUID>`);
  parts.push(`<cbc:IssueDate>${escapeXml(document.issueDate)}</cbc:IssueDate>`);
  parts.push(
    `<cbc:InvoiceTypeCode name="${jofotaraTypeName(issuer)}">${credit ? "381" : "388"}</cbc:InvoiceTypeCode>`,
  );
  if (document.note) parts.push(`<cbc:Note>${escapeXml(document.note)}</cbc:Note>`);
  parts.push(
    `<cbc:DocumentCurrencyCode>${escapeXml(document.currency)}</cbc:DocumentCurrencyCode>`,
  );
  parts.push(`<cbc:TaxCurrencyCode>${escapeXml(document.currency)}</cbc:TaxCurrencyCode>`);
  if (credit && document.original) {
    parts.push(
      "<cac:BillingReference><cac:InvoiceDocumentReference>" +
        `<cbc:ID>${escapeXml(document.original.number)}</cbc:ID>` +
        `<cbc:UUID>${escapeXml(document.original.uuid)}</cbc:UUID>` +
        `<cbc:DocumentDescription>${formatAmount(document.original.totalMinor, unit)}</cbc:DocumentDescription>` +
        "</cac:InvoiceDocumentReference></cac:BillingReference>",
    );
  }
  parts.push(
    "<cac:AdditionalDocumentReference><cbc:ID>ICV</cbc:ID>" +
      `<cbc:UUID>${document.icv}</cbc:UUID></cac:AdditionalDocumentReference>`,
  );
  parts.push(
    "<cac:AccountingSupplierParty><cac:Party>" +
      "<cac:PostalAddress><cac:Country><cbc:IdentificationCode>JO</cbc:IdentificationCode></cac:Country></cac:PostalAddress>" +
      `<cac:PartyTaxScheme><cbc:CompanyID>${escapeXml(issuer.tin)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` +
      `<cac:PartyLegalEntity><cbc:RegistrationName>${escapeXml(issuer.registrationName)}</cbc:RegistrationName></cac:PartyLegalEntity>` +
      "</cac:Party></cac:AccountingSupplierParty>",
  );
  parts.push(
    "<cac:AccountingCustomerParty><cac:Party>" +
      `<cac:PartyIdentification><cbc:ID schemeID="${buyer.idScheme}">${escapeXml(buyer.id ?? "")}</cbc:ID></cac:PartyIdentification>` +
      "<cac:PostalAddress>" +
      (buyer.postalZone ? `<cbc:PostalZone>${escapeXml(buyer.postalZone)}</cbc:PostalZone>` : "") +
      (buyer.countrySubentity
        ? `<cbc:CountrySubentityCode>${escapeXml(buyer.countrySubentity)}</cbc:CountrySubentityCode>`
        : "") +
      "<cac:Country><cbc:IdentificationCode>JO</cbc:IdentificationCode></cac:Country>" +
      "</cac:PostalAddress>" +
      "<cac:PartyTaxScheme>" +
      (buyer.id ? `<cbc:CompanyID>${escapeXml(buyer.id)}</cbc:CompanyID>` : "") +
      "<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>" +
      `<cac:PartyLegalEntity><cbc:RegistrationName>${escapeXml(buyer.name ?? "")}</cbc:RegistrationName></cac:PartyLegalEntity>` +
      "</cac:Party>" +
      (buyer.phone
        ? `<cac:AccountingContact><cbc:Telephone>${escapeXml(buyer.phone)}</cbc:Telephone></cac:AccountingContact>`
        : "") +
      "</cac:AccountingCustomerParty>",
  );
  parts.push(
    "<cac:SellerSupplierParty><cac:Party><cac:PartyIdentification>" +
      `<cbc:ID>${escapeXml(issuer.incomeSourceSequence)}</cbc:ID>` +
      "</cac:PartyIdentification></cac:Party></cac:SellerSupplierParty>",
  );
  if (credit) {
    parts.push(
      '<cac:PaymentMeans><cbc:PaymentMeansCode listID="UN/ECE 4461">10</cbc:PaymentMeansCode>' +
        `<cbc:InstructionNote>${escapeXml(document.reason ?? "")}</cbc:InstructionNote></cac:PaymentMeans>`,
    );
  }
  parts.push(
    "<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator>" +
      "<cbc:AllowanceChargeReason>discount</cbc:AllowanceChargeReason>" +
      `${amount("Amount", totals.allowance, unit)}</cac:AllowanceCharge>`,
  );
  if (taxed) {
    let subtotals = "";
    if (credit) {
      const groups = new Map<
        string,
        { category: string; percent: number; taxable: bigint; tax: bigint }
      >();
      for (const line of document.lines) {
        const key = `${line.taxCategory}|${line.taxPercent}`;
        const group = groups.get(key) ?? {
          category: line.taxCategory,
          percent: line.taxPercent,
          taxable: 0n,
          tax: 0n,
        };
        group.taxable += lineNetMinor(line);
        group.tax += line.taxMinor;
        groups.set(key, group);
      }
      for (const group of groups.values()) {
        subtotals +=
          "<cac:TaxSubtotal>" +
          amount("TaxableAmount", group.taxable, unit) +
          amount("TaxAmount", group.tax, unit) +
          taxCategory(group.category, group.percent) +
          "</cac:TaxSubtotal>";
      }
    }
    parts.push(`<cac:TaxTotal>${amount("TaxAmount", totals.tax, unit)}${subtotals}</cac:TaxTotal>`);
  }
  parts.push(
    "<cac:LegalMonetaryTotal>" +
      amount("TaxExclusiveAmount", totals.exclusive, unit) +
      amount("TaxInclusiveAmount", totals.inclusive, unit) +
      amount("AllowanceTotalAmount", totals.allowance, unit) +
      (credit && taxed ? amount("PrepaidAmount", 0n, unit) : "") +
      amount("PayableAmount", totals.payable, unit) +
      "</cac:LegalMonetaryTotal>",
  );
  for (const line of document.lines) {
    const net = lineNetMinor(line);
    parts.push(
      "<cac:InvoiceLine>" +
        `<cbc:ID>${line.id}</cbc:ID>` +
        `<cbc:InvoicedQuantity unitCode="PCE">${formatNumber(line.quantity)}</cbc:InvoicedQuantity>` +
        amount("LineExtensionAmount", net, unit) +
        (taxed
          ? "<cac:TaxTotal>" +
            amount("TaxAmount", line.taxMinor, unit) +
            amount("RoundingAmount", net + line.taxMinor, unit) +
            "<cac:TaxSubtotal>" +
            amount("TaxableAmount", net, unit) +
            amount("TaxAmount", line.taxMinor, unit) +
            taxCategory(line.taxCategory, line.taxPercent) +
            "</cac:TaxSubtotal></cac:TaxTotal>"
          : "") +
        `<cac:Item><cbc:Name>${escapeXml(line.name)}</cbc:Name></cac:Item>` +
        "<cac:Price>" +
        amount("PriceAmount", line.unitPriceMinor, unit) +
        "<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator>" +
        "<cbc:AllowanceChargeReason>DISCOUNT</cbc:AllowanceChargeReason>" +
        amount("Amount", line.discountMinor, unit) +
        "</cac:AllowanceCharge></cac:Price>" +
        "</cac:InvoiceLine>",
    );
  }
  parts.push("</Invoice>");
  return parts.join("\n");
}

// ---------------------------------------------------------------------------------------------------
// Checking a document before it is sent
// ---------------------------------------------------------------------------------------------------

const SCALE = 9;
const ONE = 10n ** BigInt(SCALE);
/** The service is said to tolerate 0.001 at most (Qoyod, citing guide v1.5); Studafy allows none above it. */
const TOLERANCE = 10n ** BigInt(SCALE - 3);

/** A decimal string at 9 decimal places, or null when it is not a plain non-negative decimal. */
function decimal(text: string | undefined): bigint | null {
  if (text === undefined || !/^\d+(\.\d{1,9})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole!) * ONE + BigInt(fraction.padEnd(SCALE, "0"));
}

function near(a: bigint, b: bigint): boolean {
  const difference = a > b ? a - b : b - a;
  return difference <= TOLERANCE;
}

const HEADER_ORDER = [
  "cbc:ProfileID",
  "cbc:ID",
  "cbc:UUID",
  "cbc:IssueDate",
  "cbc:InvoiceTypeCode",
  "cbc:Note",
  "cbc:DocumentCurrencyCode",
  "cbc:TaxCurrencyCode",
  "cac:BillingReference",
  "cac:AdditionalDocumentReference",
  "cac:AccountingSupplierParty",
  "cac:AccountingCustomerParty",
  "cac:SellerSupplierParty",
  "cac:PaymentMeans",
  "cac:AllowanceCharge",
  "cac:TaxTotal",
  "cac:LegalMonetaryTotal",
  "cac:InvoiceLine",
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Check a JoFotara document: the elements ISTD requires, in UBL's order, amounts that are plain
 * decimals in `JO`, and totals that add up line by line and overall. Returns every problem found;
 * empty means fit to send. Schema-level only: whether ISTD accepts the taxpayer, its credentials or
 * the buyer is only known by sending it.
 */
export function validateJoFotaraXml(xml: string): string[] {
  let root: XmlElement;
  try {
    root = parseXml(xml);
  } catch (error) {
    return [`Not well-formed XML: ${(error as Error).message}`];
  }
  const problems: string[] = [];
  const need = (condition: boolean, problem: string) => {
    if (!condition) problems.push(problem);
  };

  need(root.name === "Invoice", "The root element must be Invoice (credit notes too)");
  need(
    root.attributes.xmlns === "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
    "The UBL Invoice-2 namespace is missing",
  );
  for (const prefix of ["cac", "cbc"]) {
    need(root.attributes[`xmlns:${prefix}`] !== undefined, `The ${prefix} namespace is missing`);
  }

  // Order of the header elements, as the UBL schema requires.
  let position = -1;
  for (const element of root.children) {
    const index = HEADER_ORDER.indexOf(element.name);
    if (index === -1) {
      problems.push(`Unexpected element ${element.name}`);
      continue;
    }
    if (index < position) problems.push(`${element.name} is out of order`);
    position = Math.max(position, index);
  }

  need(textAt(root, "cbc:ProfileID") === "reporting:1.0", "ProfileID must be reporting:1.0");
  need(Boolean(textAt(root, "cbc:ID")), "The invoice number (cbc:ID) is missing");
  need(UUID.test(textAt(root, "cbc:UUID") ?? ""), "cbc:UUID must be a UUID");
  need(
    /^\d{4}-\d{2}-\d{2}$/.test(textAt(root, "cbc:IssueDate") ?? ""),
    "IssueDate must be YYYY-MM-DD",
  );

  const typeCode = child(root, "cbc:InvoiceTypeCode");
  const typeName = typeCode?.attributes.name ?? "";
  const code = typeCode?.text.trim();
  need(
    code === "388" || code === "381",
    "InvoiceTypeCode must be 388 (invoice) or 381 (credit note)",
  );
  need(
    /^[0-2][12][123]$/.test(typeName),
    "InvoiceTypeCode name must be scope, payment and track digits",
  );
  const credit = code === "381";
  const receivable = typeName[1] === "2";
  const taxed = typeName[2] === "2" || typeName[2] === "3";

  need(Boolean(textAt(root, "cbc:DocumentCurrencyCode")), "DocumentCurrencyCode is missing");
  need(Boolean(textAt(root, "cbc:TaxCurrencyCode")), "TaxCurrencyCode is missing");

  const icv = child(root, "cac:AdditionalDocumentReference");
  need(
    textAt(icv, "cbc:ID") === "ICV" && /^\d+$/.test(textAt(icv, "cbc:UUID") ?? ""),
    "The invoice counter (AdditionalDocumentReference ICV) is missing",
  );

  const supplier = child(root, "cac:AccountingSupplierParty", "cac:Party");
  need(
    textAt(supplier, "cac:PostalAddress", "cac:Country", "cbc:IdentificationCode") === "JO",
    "The seller's country must be JO",
  );
  need(
    /^\d+$/.test(textAt(supplier, "cac:PartyTaxScheme", "cbc:CompanyID") ?? ""),
    "The seller's TIN must be digits",
  );
  need(
    Boolean(textAt(supplier, "cac:PartyLegalEntity", "cbc:RegistrationName")),
    "The seller's registered name is missing",
  );

  const customer = child(root, "cac:AccountingCustomerParty");
  need(customer !== undefined, "AccountingCustomerParty is missing");
  const buyerId = child(customer, "cac:Party", "cac:PartyIdentification", "cbc:ID");
  need(
    buyerId === undefined || ["NIN", "PN", "TN"].includes(buyerId.attributes.schemeID ?? ""),
    "The buyer's id scheme must be NIN, PN or TN",
  );
  need(
    buyerId === undefined || buyerId.text.trim() === "" || /^\d+$/.test(buyerId.text.trim()),
    "The buyer's id must be digits",
  );
  if (receivable) {
    need(
      Boolean(textAt(customer, "cac:Party", "cac:PartyLegalEntity", "cbc:RegistrationName")),
      "A receivable invoice needs the buyer's name",
    );
  }
  const phone = textAt(customer, "cac:AccountingContact", "cbc:Telephone");
  need(phone === undefined || /^\d{9,15}$/.test(phone), "The buyer's phone must be 9 to 15 digits");

  need(
    /^\d+$/.test(
      textAt(root, "cac:SellerSupplierParty", "cac:Party", "cac:PartyIdentification", "cbc:ID") ??
        "",
    ),
    "The income source sequence (SellerSupplierParty) must be digits",
  );

  if (credit) {
    const reference = child(root, "cac:BillingReference", "cac:InvoiceDocumentReference");
    need(Boolean(textAt(reference, "cbc:ID")), "A credit note must name the original invoice");
    need(UUID.test(textAt(reference, "cbc:UUID") ?? ""), "A credit note needs the original's UUID");
    need(
      decimal(textAt(reference, "cbc:DocumentDescription")) !== null,
      "A credit note needs the original invoice's total",
    );
    need(
      Boolean(textAt(root, "cac:PaymentMeans", "cbc:InstructionNote")),
      "A credit note needs its reason (PaymentMeans InstructionNote)",
    );
  } else {
    need(
      child(root, "cac:BillingReference") === undefined,
      "Only a credit note has a BillingReference",
    );
  }

  // Every amount: a plain decimal in "JO".
  const walk = (element: XmlElement) => {
    if ("currencyID" in element.attributes) {
      need(element.attributes.currencyID === "JO", `${element.name} must be in currencyID="JO"`);
      need(decimal(element.text.trim()) !== null, `${element.name} is not a plain decimal amount`);
    }
    element.children.forEach(walk);
  };
  walk(root);

  // Lines.
  const lines = children(root, "cac:InvoiceLine");
  need(lines.length > 0, "An invoice needs at least one line");
  const ids = new Set<string>();
  let exclusive = 0n;
  let allowance = 0n;
  let lineTax = 0n;
  for (const line of lines) {
    const id = textAt(line, "cbc:ID") ?? "";
    need(/^\d+$/.test(id) && !ids.has(id), `Line ids must be unique numbers (${id || "missing"})`);
    ids.add(id);
    const quantityElement = child(line, "cbc:InvoicedQuantity");
    const quantity = decimal(quantityElement?.text.trim());
    need(quantityElement?.attributes.unitCode === "PCE", `Line ${id}: unitCode must be PCE`);
    need(quantity !== null && quantity > 0n, `Line ${id}: the quantity must be above 0`);
    need(Boolean(textAt(line, "cac:Item", "cbc:Name")), `Line ${id}: the item name is missing`);
    const price = decimal(textAt(line, "cac:Price", "cbc:PriceAmount"));
    const discount = decimal(textAt(line, "cac:Price", "cac:AllowanceCharge", "cbc:Amount")) ?? 0n;
    const net = decimal(textAt(line, "cbc:LineExtensionAmount"));
    if (quantity === null || price === null || net === null) {
      problems.push(`Line ${id}: quantity, price or net amount is missing`);
      continue;
    }
    const gross = (quantity * price) / ONE;
    need(
      near(gross - discount, net),
      `Line ${id}: quantity x price - discount must equal its net amount`,
    );
    exclusive += gross;
    allowance += discount;

    const tax = child(line, "cac:TaxTotal");
    if (!taxed) {
      need(tax === undefined, `Line ${id}: an income taxpayer's invoice carries no tax`);
      continue;
    }
    if (tax === undefined) {
      problems.push(`Line ${id}: a sales taxpayer's line needs its TaxTotal`);
      continue;
    }
    const taxAmount = decimal(textAt(tax, "cbc:TaxAmount")) ?? 0n;
    const rounding = decimal(textAt(tax, "cbc:RoundingAmount"));
    need(
      rounding !== null && near(rounding, net + taxAmount),
      `Line ${id}: RoundingAmount must be net + tax`,
    );
    const subtotal = child(tax, "cac:TaxSubtotal");
    need(
      near(decimal(textAt(subtotal, "cbc:TaxableAmount")) ?? -1n, net),
      `Line ${id}: TaxableAmount must equal the net amount`,
    );
    need(
      near(decimal(textAt(subtotal, "cbc:TaxAmount")) ?? -1n, taxAmount),
      `Line ${id}: the subtotal's tax must equal the line's`,
    );
    const category = textAt(subtotal, "cac:TaxCategory", "cbc:ID");
    const percentText = textAt(subtotal, "cac:TaxCategory", "cbc:Percent");
    const percent = Number(percentText);
    if (category === "S") {
      need(
        JOFOTARA_STANDARD_RATES.includes(percent),
        `Line ${id}: ${percentText ?? "no"}% is not a rate ISTD accepts`,
      );
      need(
        near(taxAmount, (net * BigInt(Math.round(percent * 1000))) / 100_000n),
        `Line ${id}: the tax must be the net amount at ${percent}%`,
      );
    } else if (category === "Z" || category === "O") {
      need(
        percent === 0 && taxAmount === 0n,
        `Line ${id}: an exempt or zero-rated line has 0% and no tax`,
      );
    } else {
      problems.push(`Line ${id}: tax category must be S, Z or O`);
    }
    lineTax += taxAmount;
  }

  // Document totals.
  const header = child(root, "cac:AllowanceCharge");
  need(header !== undefined, "The document-level AllowanceCharge is missing");
  need(
    near(decimal(textAt(header, "cbc:Amount")) ?? -1n, allowance),
    "The document discount must equal the lines' discounts",
  );
  const taxTotal = child(root, "cac:TaxTotal");
  let tax = 0n;
  if (taxed) {
    tax = decimal(textAt(taxTotal, "cbc:TaxAmount")) ?? -1n;
    need(near(tax, lineTax), "The document's tax must equal the lines' tax");
    if (credit) {
      const subtotals = children(taxTotal, "cac:TaxSubtotal");
      need(subtotals.length > 0, "A sales credit note lists its tax per rate (TaxSubtotal)");
      const sum = subtotals.reduce(
        (total, s) => total + (decimal(textAt(s, "cbc:TaxAmount")) ?? 0n),
        0n,
      );
      need(near(sum, tax), "The credit note's tax subtotals must add up to its tax");
    }
  } else {
    need(taxTotal === undefined, "An income taxpayer's invoice carries no TaxTotal");
  }
  const totals = child(root, "cac:LegalMonetaryTotal");
  const exclusiveText = decimal(textAt(totals, "cbc:TaxExclusiveAmount"));
  const inclusiveText = decimal(textAt(totals, "cbc:TaxInclusiveAmount"));
  const allowanceText = decimal(textAt(totals, "cbc:AllowanceTotalAmount"));
  const payableText = decimal(textAt(totals, "cbc:PayableAmount"));
  need(
    exclusiveText !== null && near(exclusiveText, exclusive),
    "TaxExclusiveAmount must be the lines' quantity x price",
  );
  need(
    allowanceText !== null && near(allowanceText, allowance),
    "AllowanceTotalAmount must be the lines' discounts",
  );
  need(
    inclusiveText !== null && near(inclusiveText, exclusive - allowance + tax),
    "TaxInclusiveAmount must be TaxExclusiveAmount - discounts + tax",
  );
  need(
    payableText !== null && inclusiveText !== null && near(payableText, inclusiveText),
    "PayableAmount must equal TaxInclusiveAmount",
  );
  if (credit && taxed) {
    need(
      child(totals, "cbc:PrepaidAmount") !== undefined,
      "A sales credit note carries PrepaidAmount",
    );
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------------------------------

interface JoFotaraMessage {
  EINV_CODE?: string;
  EINV_MESSAGE?: string;
}

interface JoFotaraResponse {
  EINV_STATUS?: string;
  EINV_QR?: string | null;
  EINV_INV_UUID?: string | null;
  EINV_NUM?: string | null;
  EINV_SINGED_INVOICE?: string | null;
  EINV_MESSAGE?: string | null;
  EINV_RESULTS?: { status?: string; ERRORS?: JoFotaraMessage[] | null } | null;
}

/** Read JoFotara's answer. The body decides, not the HTTP status (ISTD's guidelines). */
export function parseJoFotaraResponse(httpStatus: number, body: unknown): EInvoiceOutcome {
  const response = (body !== null && typeof body === "object" ? body : {}) as JoFotaraResponse;
  const errors = (response.EINV_RESULTS?.ERRORS ?? [])
    .map((error) => [error.EINV_CODE, error.EINV_MESSAGE].filter(Boolean).join(": "))
    .filter(Boolean);
  if (typeof response.EINV_MESSAGE === "string" && response.EINV_MESSAGE.trim()) {
    errors.push(response.EINV_MESSAGE.trim());
  }
  const base = {
    httpStatus,
    governmentUuid: response.EINV_INV_UUID ?? null,
    governmentNumber: response.EINV_NUM ?? null,
    qr: response.EINV_QR ?? null,
    signedDocument: response.EINV_SINGED_INVOICE ?? null,
    raw: body,
  };
  const status = response.EINV_STATUS;
  if ((status === "SUBMITTED" || status === "ALREADY_SUBMITTED") && base.qr) {
    return { ...base, outcome: "accepted", errors: [] };
  }
  if (httpStatus === 403) {
    return {
      ...base,
      outcome: "rejected",
      errors: ["JoFotara refused the Client-Id or Secret-Key", ...errors],
    };
  }
  if (status === "NOT_SUBMITTED" || errors.length > 0 || httpStatus === 400) {
    return {
      ...base,
      outcome: "rejected",
      errors: errors.length > 0 ? errors : [`JoFotara answered ${httpStatus}`],
    };
  }
  if (httpStatus === 500 && status !== undefined) {
    // ISTD: a 500 with an answer usually means the TIN or income source sequence is wrong.
    return {
      ...base,
      outcome: "rejected",
      errors: ["JoFotara answered 500: check the TIN and income source sequence"],
    };
  }
  return {
    ...base,
    outcome: "unknown",
    errors: [`JoFotara gave no usable answer (HTTP ${httpStatus})`],
  };
}

async function post(
  payload: string,
  credentials: EInvoiceCredentials,
  options: SubmitOptions,
): Promise<{ status: number; body: unknown }> {
  const response = await (options.fetch ?? fetch)(JOFOTARA_SUBMIT_URL, {
    method: "POST",
    headers: {
      "Client-Id": credentials.clientId,
      "Secret-Key": credentials.secretKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ invoice: payload }),
    signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // Not JSON (a gateway page); kept as text.
  }
  return { status: response.status, body };
}

export async function submitToJoFotara(
  xml: string,
  credentials: EInvoiceCredentials,
  options: SubmitOptions = {},
): Promise<EInvoiceOutcome> {
  try {
    const { status, body } = await post(
      Buffer.from(xml, "utf8").toString("base64"),
      credentials,
      options,
    );
    return parseJoFotaraResponse(status, body);
  } catch (error) {
    return {
      outcome: "unknown",
      httpStatus: null,
      governmentUuid: null,
      governmentNumber: null,
      qr: null,
      signedDocument: null,
      errors: [`JoFotara could not be reached: ${(error as Error).message}`],
      raw: null,
    };
  }
}

/**
 * JoFotara has no sandbox and no ping: every accepted document is a real invoice. The check sends
 * an empty document, which can never be registered, and reads the HTTP status: 403 means the
 * credentials were refused; a 400 (the empty document refused) means they were accepted. ISTD does
 * not document this use, so anything else is reported as inconclusive rather than guessed.
 */
export async function testJoFotaraConnection(
  credentials: EInvoiceCredentials,
  options: SubmitOptions = {},
): Promise<ConnectionCheck> {
  try {
    const { status } = await post("", credentials, { timeoutMs: 20_000, ...options });
    if (status === 401 || status === 403) {
      return {
        status: "credentials_refused",
        detail: "JoFotara refused the Client-Id or Secret-Key",
      };
    }
    if (status === 400) {
      return {
        status: "ok",
        detail:
          "JoFotara accepted the credentials (the empty test document was refused, as expected)",
      };
    }
    return { status: "inconclusive", detail: `JoFotara answered HTTP ${status} to the test` };
  } catch (error) {
    return {
      status: "unreachable",
      detail: `JoFotara could not be reached: ${(error as Error).message}`,
    };
  }
}

export const jofotaraProvider: EInvoicingProvider = {
  id: "jofotara",
  build: buildJoFotaraXml,
  validate: validateJoFotaraXml,
  submit: submitToJoFotara,
  testConnection: testJoFotaraConnection,
};
