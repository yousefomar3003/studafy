# Government e-invoicing (JoFotara)

Studafy reports a school's invoices and credit notes to Jordan's national e-invoicing system,
JoFotara (Income and Sales Tax Department, ISTD), and prints the QR code it issues. It is per
school, **off by default**, and starts as a **dry run** (built and checked, never sent).

| Piece                                                       | Where                                                                                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Settings and documents tables                               | `db/migrations/000301_einvoicing.sql`                                                |
| UBL builder, validator, response parser, provider interface | `packages/billing/src/einvoicing/`                                                   |
| Settings, connection test, documents list, retry            | `apps/api/src/modules/finance/einvoicing/`                                           |
| Queueing on submit                                          | `apps/api/src/erpnext/webhook.ts` (`queueEInvoice`)                                  |
| Worker (every 5 minutes)                                    | `apps/workers/src/queues/billing/einvoicing.ts`, job `run-einvoice-submissions`      |
| QR on receipts                                              | `apps/api/src/modules/finance/receipts/render.ts`                                    |
| Screens                                                     | `/portal/finance/settings/einvoicing`, `/portal/finance/einvoices`, the invoice page |

## How it works

1. A Sales Invoice (or a Sales Invoice return, a credit note) is submitted in ERPNext. The webhook
   queues it as a `pending` row in `app.einvoice_documents`, keyed by the ERPNext name. Only
   documents dated on or after the day the school turned e-invoicing on (`enabled_from`) are queued.
   A credit note is queued only when the invoice it reverses was. The worker also sweeps
   `invoice_cache` every run, so a missed webhook is caught.
2. The worker reads the invoice from ERPNext and builds the UBL 2.1 document from it. Tax comes from
   the school's sales tax settings. Tax off reports the school as an income taxpayer (type name
   `0x1`, no tax elements). Tax on reports it as a general sales taxpayer (`0x2`, a tax per line;
   exempt fee categories as `Z` or `O`). Then it checks the document against the ISTD rules
   (`validateJoFotaraXml`).
3. Dry run: the document becomes `validated` and is stored (`submitted_xml`). Production: it is
   posted to `https://backend.jofotara.gov.jo/core/invoices/` with the school's Client-Id and
   Secret-Key.
4. Outcomes:
   - `accepted` stores the government UUID, its number and the QR payload. The QR is printed on the
     invoice page (print view) and on receipts for that invoice.
   - `failed` is a rejection, or a document that does not add up. It waits for the officer (Finance
     › E-invoices › Send again) with the reason.
   - With no usable answer (timeout, 5xx), the document is resent with backoff: 5 minutes, doubling
     up to 6 hours, for 8 attempts. Then it is `failed`.
5. A document's number, UUID and invoice counter (ICV) are fixed at its first attempt and committed
   _before_ it is sent. A resend after a lost answer is therefore the same document, and JoFotara
   answers `ALREADY_SUBMITTED` with the original QR instead of registering it twice.

Credentials are sealed with the records keyring (ADR-019, `lib/security/school-credentials.ts`,
subject `school_credential`, bound to school and field). They are never returned: responses carry
only `*_set` and a mask. The audit row records only that a credential changed.

## Turning it on for a school (operator steps)

1. The school registers on the JoFotara portal and gets its TIN, the **income source sequence**
   ("تسلسل مصدر الدخل") of the activity, and the API **Client-Id** and **Secret-Key**.
2. A school admin opens Finance › Settings › Government e-invoicing, enters the TIN, sequence,
   registered name, invoice type (receivable for fees billed before payment), and how exempt fee
   categories are reported. They leave the mode on **Dry run** and turn it on.
3. Watch Finance › E-invoices for a few days. Every new invoice should reach `Checked (dry run)`. A
   `failed` row names the rule it broke: fix the ERPNext data or the settings, then send it again.
4. Enter the Client-Id and Secret-Key, then **Test connection**. Switch to **Production**. Documents
   only checked in the dry run are not sent automatically. To send one (if the school needs them
   reported), use Send again on it.
5. Production needs `RECORDS_ENCRYPTION_KEYS` / `RECORDS_ENCRYPTION_CURRENT_KEY_ID` on both the API
   and the workers. Production already requires them. The worker refuses to run e-invoicing without
   a keyring.

There is **no sandbox**: every document accepted in production is a real fiscal invoice, and it can
only be reversed by a credit note. Test with dry run only.

## Known gaps and decisions

- **Refunds and write-offs made as Journal Entries** (the refunds module) are not Sales Invoice
  returns, so they are not e-invoiced. Only Sales Invoice returns are (a waived late fee is one).
  Until refunds issue returns, a refunded e-invoiced invoice needs a manual credit note in ERPNext.
- **Buyer identity.** The buyer is the ERPNext customer name with an empty national id (`NIN`) and
  the primary guardian's phone. The guides do not settle what to send for an anonymous buyer;
  receivable invoices require a name, which is always sent.
- **The connection test** posts an empty document. JoFotara answers 401/403 for bad credentials
  and 400 for a bad document, so a 400 means the credentials passed. This is inferred from the
  error tables, not documented as a ping.
- **ICV gaps.** A document gets its counter on first attempt, even if that attempt cannot read
  ERPNext. The counter therefore increases but may skip, and is not in issue order. The guides
  require it to increase; they do not require it to be gapless.
- **Credit notes** wait for the original to be accepted (or checked in a dry run) and retry until it
  is.
- **The older JoInvoice artifact** (`GET /api/finance/reports/joinvoice/{invoiceId}`,
  `packages/finance-reporting`) still exists. It generates a file for download only and is not this
  pipeline. Consolidating the two is a follow-up.
- **Live submission is unverified.** The builder is checked against Odoo's JoFotara fixtures and
  the guide's rules. Submission and response handling are tested against a mocked endpoint. Before
  the first production school, do a supervised first submission and compare the response with
  `parseJoFotaraResponse`.

## Spec sources and uncertainties

Researched 2026-12 (the ISTD portal itself was not reachable for automated reading):

- ISTD "National E-invoicing System – Integration guide" v1.4 and its 2024 appendix. Mirrors:
  `github.com/aboameen22/National-E-invoicing-System-JoFotara/tree/main/pdf` and
  `github.com/jafar-albadarneh/jofotara/blob/main/docs/integration-docs.pdf`.
- Odoo's `l10n_jo_edi` (`github.com/odoo/odoo/tree/master/addons/l10n_jo_edi`). Its test files
  `tests/test_files/type_1..8.xml` are copied as fixtures (LGPL-3.0) into
  `packages/billing/src/__tests__/fixtures/`.
- Community clients: `jafar-albadarneh/jofotara`, `Zaid-Mone/JoFotara_Integration`,
  `SamiHajbi/ERPNEXT-JORDAN-E-Invoicing`, `balwahidi/jofotara-kit`.
- Qoyod's articles citing guide v1.5: `qoyod.com/en/learn/jofotara-api-response/`,
  `/jofotara-error-400/`, `/test-jofotara-submission/`, `/jofotara-developer-prerequisites/`.

Points the sources disagree on or leave open, and what we chose:

| Point                          | Choice                                                                               |
| ------------------------------ | ------------------------------------------------------------------------------------ |
| Guide v1.5 not seen first-hand | Built to v1.4 + appendix + Odoo; v1.5 per Qoyod changes nothing we emit              |
| `IssueDate` format             | `YYYY-MM-DD` (Odoo, v1.4); some samples show `DD-MM-YYYY`                            |
| HTTP status of a rejection     | Any `NOT_SUBMITTED` or `EINV_RESULTS.ERRORS` is a rejection, whatever the status     |
| Buyer `schemeID` without an id | `NIN` with an empty value                                                            |
| Line `TaxableAmount`           | Line net (Odoo)                                                                      |
| `Z` vs `O` for exempt fees     | School setting, default `Z`; tuition's VAT status is the school's call               |
| Amount precision               | 3 decimals (the currency's minor unit if more); totals and line tax checked to 0.001 |

## ZATCA (Saudi Arabia) and UAE: what they would need

Not built. The provider interface (`EInvoicingProvider`: build, validate, submit, testConnection)
is shaped for them.

- **ZATCA (Fatoora)**:
  - CSID onboarding per device (CSR, compliance CSID, then production CSID).
  - ECDSA (secp256k1) signing with XAdES in the UBL extensions.
  - A previous-invoice-hash chain (PIH) per device, and an ICV counter.
  - B2B invoices are _cleared_ synchronously before they are valid; B2C invoices are _reported_
    within 24 hours.
  - A TLV QR (seller, VAT number, time, totals, hash, signature, key) generated locally.
  - It needs a signing-key store and a strictly ordered per-device queue.
- **UAE**:
  - Peppol PINT-AE through an accredited service provider (5-corner model).
  - Mandatory for large businesses from 2027 (pilot in 2026).
  - The integration is with the ASP's API, not with the tax authority.
