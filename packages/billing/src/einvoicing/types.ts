/**
 * Government e-invoicing (000301): what every provider is given and gives back.
 *
 * A provider turns one normalized document (an invoice or a credit note, amounts in minor units)
 * into the authority's format, checks it, and submits it. Jordan's JoFotara is the only provider so
 * far (jofotara.ts). The shape leaves room for the next two (docs/runbooks/finance-einvoicing.md):
 *
 * - Saudi Arabia (ZATCA phase 2) needs per-device onboarding (a CSR exchanged for a compliance,
 *   then a production, CSID), an ECDSA signature and the previous invoice's hash in each document,
 *   strictly sequential submissions per device, a QR built locally, and clearance (B2B, synchronous)
 *   versus reporting (B2C, within 24 h). `EInvoiceOutcome.signedDocument` and the per-school counter
 *   are the places that land; the hash chain would be a new column on the settings.
 * - The UAE (Peppol PINT-AE, from 2027) goes through an accredited service provider rather than a
 *   government API, and answers asynchronously: `outcome: "unknown"` plus a later status poll.
 */

export type EInvoicingProviderId = "jofotara";

export type EInvoiceKind = "invoice" | "credit_note";

/** ISTD's tax category codes: S standard (rate above 0), Z exempt, O zero-rated. */
export type EInvoiceTaxCategory = "S" | "Z" | "O";

export interface EInvoiceLine {
  /** Line number; on a credit note, the original invoice's line number. */
  id: number;
  name: string;
  quantity: number;
  /** Unit price before discount and before tax. */
  unitPriceMinor: bigint;
  /** The line's discount (quantity x unit price less this is the line's net amount). */
  discountMinor: bigint;
  taxCategory: EInvoiceTaxCategory;
  /** Percent; 0 for Z and O. */
  taxPercent: number;
  taxMinor: bigint;
}

export interface EInvoiceBuyer {
  name: string | null;
  /** NIN national id, PN passport/residence number, TN tax number. */
  idScheme: "NIN" | "PN" | "TN";
  id: string | null;
  phone: string | null;
  postalZone: string | null;
  /** ISO 3166-2 subdivision, e.g. JO-AM. */
  countrySubentity: string | null;
}

export interface EInvoiceDocument {
  kind: EInvoiceKind;
  /** cbc:ID. */
  number: string;
  /** cbc:UUID: ours, fixed at the first attempt. */
  uuid: string;
  /** Invoice counter value. */
  icv: number;
  issueDate: string;
  currency: string;
  minorUnit: number;
  note: string | null;
  buyer: EInvoiceBuyer;
  lines: EInvoiceLine[];
  /** A credit note's original invoice: its number, UUID and what it totalled. */
  original: { number: string; uuid: string; totalMinor: bigint } | null;
  /** A credit note's reason. */
  reason: string | null;
}

/** The school as a taxpayer. */
export interface EInvoiceIssuer {
  tin: string;
  incomeSourceSequence: string;
  registrationName: string;
  /** Not registered for sales tax ('income') or registered ('general_sales'). */
  track: "income" | "general_sales";
  paymentMethod: "cash" | "receivable";
}

export interface EInvoiceCredentials {
  clientId: string;
  secretKey: string;
}

/**
 * What the authority said. `accepted`: registered, with its id and the QR to print. `rejected`:
 * refused for something in the document or the settings; resending it unchanged will not help.
 * `unknown`: no usable answer (timeout, 5xx); resend the same document.
 */
export interface EInvoiceOutcome {
  outcome: "accepted" | "rejected" | "unknown";
  httpStatus: number | null;
  governmentUuid: string | null;
  governmentNumber: string | null;
  qr: string | null;
  /** The authority's own copy (JoFotara returns the XML it signed). */
  signedDocument: string | null;
  errors: string[];
  /** The response body, for the record. */
  raw: unknown;
}

export interface ConnectionCheck {
  status: "ok" | "credentials_refused" | "unreachable" | "inconclusive" | "unsupported";
  detail: string;
}

export interface SubmitOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export interface EInvoicingProvider {
  readonly id: EInvoicingProviderId;
  build(document: EInvoiceDocument, issuer: EInvoiceIssuer): string;
  /** Problems with a built document; empty when it is fit to send. */
  validate(xml: string): string[];
  submit(
    xml: string,
    credentials: EInvoiceCredentials,
    options?: SubmitOptions,
  ): Promise<EInvoiceOutcome>;
  testConnection(
    credentials: EInvoiceCredentials,
    options?: SubmitOptions,
  ): Promise<ConnectionCheck>;
}
