/**
 * JoFotara documents, checked against the expected-XML fixtures of Odoo's l10n_jo_edi module
 * (fixtures/jofotara-odoo-type-*.xml, copied verbatim from odoo/odoo addons/l10n_jo_edi/tests/
 * test_files, LGPL-3.0; the `___ignore___` placeholders are values Odoo's test skips). They follow
 * ISTD's technical guide v1.4 and are the closest thing to official samples that can be run.
 * Submission is tested against a mocked HTTP endpoint: there is no JoFotara sandbox.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  buildJoFotaraXml,
  einvoiceFromErpNext,
  formatAmount,
  JOFOTARA_SUBMIT_URL,
  parseXml,
  submitToJoFotara,
  testJoFotaraConnection,
  validateJoFotaraXml,
  type EInvoiceDocument,
  type EInvoiceIssuer,
  type XmlElement,
} from "../einvoicing";

const UUID_A = "7b0f7a0e-3c39-4f43-9d0c-1a2b3c4d5e6f";
const UUID_B = "0d8e1a7c-5b44-4a7b-8f2e-6a5b4c3d2e1f";

function fixture(n: number): string {
  // Odoo's test skips the UUIDs and the counter; a document sent for real carries them.
  const uuids = [UUID_A, UUID_B];
  return (
    readFileSync(join(import.meta.dir, "fixtures", `jofotara-odoo-type-${n}.xml`), "utf8")
      .replace(/(<cbc:ID>ICV<\/cbc:ID>\s*<cbc:UUID>)___ignore___/, "$11")
      // type_2's line number (matched to the original's line by Odoo's test).
      .replace(/<cbc:ID>___ignore___<\/cbc:ID>/, "<cbc:ID>1</cbc:ID>")
      .replace(/___ignore___/g, () => uuids.shift() ?? UUID_A)
  );
}

/** Element names in document order, for comparing shapes. */
function shape(element: XmlElement, prefix = ""): string[] {
  const path = `${prefix}/${element.name}`;
  return [path, ...element.children.flatMap((child) => shape(child, path))];
}

const INCOME_ISSUER: EInvoiceIssuer = {
  tin: "8000514",
  incomeSourceSequence: "4419618",
  registrationName: "Jordan Company",
  track: "income",
  paymentMethod: "receivable",
};

const SALES_ISSUER: EInvoiceIssuer = {
  ...INCOME_ISSUER,
  incomeSourceSequence: "16683693",
  track: "general_sales",
};

/** The document of fixture type_1: 44 x 3.000 JOD less a 1.320 discount, income track, receivable. */
const TYPE_1: EInvoiceDocument = {
  kind: "invoice",
  number: "EIN_998833_0",
  uuid: UUID_A,
  icv: 1,
  issueDate: "2022-09-27",
  currency: "JOD",
  minorUnit: 3,
  note: "ملاحظات 2",
  buyer: {
    name: "Ahmad",
    idScheme: "TN",
    id: "54321",
    phone: "9627955585949",
    postalZone: "94538",
    countrySubentity: "JO-AZ",
  },
  lines: [
    {
      id: 1,
      name: "product_a",
      quantity: 44,
      unitPriceMinor: 3_000n,
      discountMinor: 1_320n,
      taxCategory: "O",
      taxPercent: 0,
      taxMinor: 0n,
    },
  ],
  original: null,
  reason: null,
};

describe("ISTD samples (Odoo fixtures) pass the checks", () => {
  for (const n of [1, 2, 3, 4, 7]) {
    test(`type_${n}`, () => {
      expect(validateJoFotaraXml(fixture(n))).toEqual([]);
    });
  }
});

describe("buildJoFotaraXml", () => {
  test("an income taxpayer's receivable invoice has the sample's structure and amounts", () => {
    const xml = buildJoFotaraXml(TYPE_1, INCOME_ISSUER);
    expect(validateJoFotaraXml(xml)).toEqual([]);
    const built = parseXml(xml);
    const sample = parseXml(fixture(1));
    expect(shape(built)).toEqual(shape(sample));
    expect(xml).toContain('<cbc:InvoiceTypeCode name="021">388</cbc:InvoiceTypeCode>');
    expect(xml).toContain(
      '<cbc:TaxExclusiveAmount currencyID="JO">132.000</cbc:TaxExclusiveAmount>',
    );
    expect(xml).toContain('<cbc:PayableAmount currencyID="JO">130.680</cbc:PayableAmount>');
    expect(xml).not.toContain("TaxTotal");
  });

  test("a general sales credit note has the sample's structure: subtotals per rate and PrepaidAmount", () => {
    const document: EInvoiceDocument = {
      ...TYPE_1,
      kind: "credit_note",
      number: "TestEIN022R",
      note: null,
      issueDate: "2023-11-10",
      lines: [
        {
          id: 1,
          name: "product_a",
          quantity: 100,
          unitPriceMinor: 10_000n,
          discountMinor: 100_000n,
          taxCategory: "S",
          taxPercent: 10,
          taxMinor: 90_000n,
        },
      ],
      original: { number: "TestEIN022", uuid: UUID_B, totalMinor: 990_000n },
      reason: "Reversal of: TestEIN022, Test_Return",
    };
    const xml = buildJoFotaraXml(document, SALES_ISSUER);
    expect(validateJoFotaraXml(xml)).toEqual([]);
    // Odoo's sample of the same credit note is in USD; the structure is the same.
    expect(shape(parseXml(xml))).toEqual(shape(parseXml(fixture(4))));
    expect(xml).toContain('<cbc:InvoiceTypeCode name="022">381</cbc:InvoiceTypeCode>');
    expect(xml).toContain('<cbc:PrepaidAmount currencyID="JO">0.000</cbc:PrepaidAmount>');
  });

  test("escapes text and writes 3 decimals", () => {
    const xml = buildJoFotaraXml(
      { ...TYPE_1, buyer: { ...TYPE_1.buyer, name: 'Ahmad & "Sons" <Ltd>' } },
      INCOME_ISSUER,
    );
    expect(xml).toContain("Ahmad &amp; &quot;Sons&quot; &lt;Ltd&gt;");
    expect(validateJoFotaraXml(xml)).toEqual([]);
    expect(formatAmount(5n, 3)).toBe("0.005");
    expect(formatAmount(150_000n, 2)).toBe("1500.000");
  });
});

describe("validateJoFotaraXml catches what the service would refuse", () => {
  const good = () => buildJoFotaraXml(TYPE_1, INCOME_ISSUER);

  test("totals that do not add up", () => {
    const xml = good().replace(
      '<cbc:PayableAmount currencyID="JO">130.680</cbc:PayableAmount>',
      '<cbc:PayableAmount currencyID="JO">130.690</cbc:PayableAmount>',
    );
    expect(validateJoFotaraXml(xml)).toContain("PayableAmount must equal TaxInclusiveAmount");
  });

  test("a line whose net is not quantity x price - discount", () => {
    const xml = good().replace(
      '<cbc:LineExtensionAmount currencyID="JO">130.680</cbc:LineExtensionAmount>',
      '<cbc:LineExtensionAmount currencyID="JO">131.000</cbc:LineExtensionAmount>',
    );
    expect(validateJoFotaraXml(xml)).toContain(
      "Line 1: quantity x price - discount must equal its net amount",
    );
  });

  test("tax on an income taxpayer's invoice, a missing buyer name on a receivable one", () => {
    const taxed = buildJoFotaraXml(
      {
        ...TYPE_1,
        lines: [{ ...TYPE_1.lines[0]!, taxCategory: "S", taxPercent: 16, taxMinor: 20_909n }],
      },
      SALES_ISSUER,
    ).replace('name="022"', 'name="021"');
    expect(validateJoFotaraXml(taxed)).toContain(
      "Line 1: an income taxpayer's invoice carries no tax",
    );

    const nameless = buildJoFotaraXml(
      { ...TYPE_1, buyer: { ...TYPE_1.buyer, name: null } },
      INCOME_ISSUER,
    );
    expect(validateJoFotaraXml(nameless)).toContain("A receivable invoice needs the buyer's name");
  });

  test("a rate ISTD does not accept, and a credit note without its original", () => {
    const xml = buildJoFotaraXml(
      {
        ...TYPE_1,
        lines: [{ ...TYPE_1.lines[0]!, taxCategory: "S", taxPercent: 6, taxMinor: 7_841n }],
      },
      SALES_ISSUER,
    );
    expect(validateJoFotaraXml(xml)).toContain("Line 1: 6.0% is not a rate ISTD accepts");

    const orphan = buildJoFotaraXml({ ...TYPE_1, kind: "credit_note", reason: "x" }, INCOME_ISSUER);
    expect(validateJoFotaraXml(orphan)).toContain("A credit note must name the original invoice");
  });

  test("malformed XML", () => {
    expect(validateJoFotaraXml("<Invoice><cbc:ID>1</Invoice>")[0]).toMatch(/^Not well-formed XML/);
  });
});

describe("einvoiceFromErpNext", () => {
  const exemptTuition = {
    taxEnabled: true,
    exemptFeeCategories: ["Tuition"],
    exemptCategoryCode: "Z" as const,
  };

  test("a fee invoice with an exempt tuition line and a taxed bus line", () => {
    const { document, problems } = einvoiceFromErpNext({
      invoice: {
        name: "ACC-SINV-2026-00011",
        customer_name: "Sami Odeh",
        posting_date: "2026-12-14",
        currency: "JOD",
        grand_total: 1_816.75,
        total_taxes_and_charges: 16,
        items: [
          {
            idx: 1,
            item_code: "Tuition",
            item_name: "Tuition",
            qty: 1,
            rate: 1500,
            amount: 1500,
            net_amount: 1500,
            item_tax_rate: '{"VAT 16% - STUD": 0}',
          },
          {
            idx: 2,
            item_code: "Bus",
            item_name: "Bus",
            qty: 1,
            rate: 100,
            amount: 100,
            net_amount: 100,
          },
          {
            idx: 3,
            item_code: "Activities",
            item_name: "Activities",
            qty: 1,
            rate: 200.75,
            amount: 200.75,
            net_amount: 200.75,
            item_tax_rate: '{"VAT 16% - STUD": 0}',
          },
        ],
        taxes: [{ charge_type: "On Net Total", account_head: "VAT 16% - STUD", rate: 16 }],
      },
      number: "ACC-SINV-2026-00011",
      uuid: UUID_A,
      icv: 7,
      minorUnit: 3,
      tax: exemptTuition,
      buyer: {
        name: "Sami Odeh",
        idScheme: "NIN",
        id: null,
        phone: null,
        postalZone: null,
        countrySubentity: null,
      },
    });
    expect(problems).toEqual([]);
    expect(
      document!.lines.map((line) => [line.taxCategory, line.taxPercent, line.taxMinor]),
    ).toEqual([
      ["Z", 0, 0n],
      ["S", 16, 16_000n],
      // Not in the exempt list, but ERPNext zero-rated it: the invoice's own rate wins.
      ["Z", 0, 0n],
    ]);
    expect(validateJoFotaraXml(buildJoFotaraXml(document!, SALES_ISSUER))).toEqual([]);
  });
});

describe("submission (mocked JoFotara)", () => {
  const credentials = { clientId: "client-1", secretKey: "secret-1" };

  function mockFetch(status: number, body: unknown, seen?: { url?: string; init?: RequestInit }) {
    return (async (url: string, init: RequestInit) => {
      if (seen) {
        seen.url = url;
        seen.init = init;
      }
      return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
  }

  test("posts the base64 XML with the credentials and reads an acceptance", async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const xml = buildJoFotaraXml(TYPE_1, INCOME_ISSUER);
    const outcome = await submitToJoFotara(xml, credentials, {
      fetch: mockFetch(
        200,
        {
          EINV_RESULTS: { status: "PASS", INFO: [], WARNINGS: [], ERRORS: [] },
          EINV_STATUS: "SUBMITTED",
          EINV_SINGED_INVOICE: "PD94bWw=",
          EINV_QR: "AQ1Kb3JkYW4gQ29tcGFueQ==",
          EINV_NUM: "EIN_998833_0",
          EINV_INV_UUID: "c5b4e7e6-0000-4000-8000-000000000001",
        },
        seen,
      ),
    });
    expect(seen.url).toBe(JOFOTARA_SUBMIT_URL);
    const headers = seen.init!.headers as Record<string, string>;
    expect(headers["Client-Id"]).toBe("client-1");
    expect(headers["Secret-Key"]).toBe("secret-1");
    const sent = JSON.parse(String(seen.init!.body)) as { invoice: string };
    expect(Buffer.from(sent.invoice, "base64").toString("utf8")).toBe(xml);
    expect(outcome).toMatchObject({
      outcome: "accepted",
      qr: "AQ1Kb3JkYW4gQ29tcGFueQ==",
      governmentUuid: "c5b4e7e6-0000-4000-8000-000000000001",
    });
  });

  test("ALREADY_SUBMITTED is an acceptance (a resend after a lost answer)", async () => {
    const outcome = await submitToJoFotara("<x/>", credentials, {
      fetch: mockFetch(200, {
        EINV_STATUS: "ALREADY_SUBMITTED",
        EINV_QR: "QR",
        EINV_INV_UUID: "u",
      }),
    });
    expect(outcome.outcome).toBe("accepted");
  });

  test("NOT_SUBMITTED is a rejection with ISTD's messages", async () => {
    const outcome = await submitToJoFotara("<x/>", credentials, {
      fetch: mockFetch(400, {
        EINV_STATUS: "NOT_SUBMITTED",
        EINV_QR: null,
        EINV_RESULTS: {
          status: "ERROR",
          ERRORS: [
            {
              EINV_CODE: "totalGeneralTaxesAmount",
              EINV_MESSAGE: "Total General Amount is Not Correct",
            },
          ],
        },
      }),
    });
    expect(outcome).toMatchObject({
      outcome: "rejected",
      errors: ["totalGeneralTaxesAmount: Total General Amount is Not Correct"],
    });
  });

  test("refused credentials are a rejection; a gateway error or a timeout is unknown (resend)", async () => {
    expect(
      (await submitToJoFotara("<x/>", credentials, { fetch: mockFetch(403, "") })).outcome,
    ).toBe("rejected");
    expect(
      (await submitToJoFotara("<x/>", credentials, { fetch: mockFetch(504, "<html/>") })).outcome,
    ).toBe("unknown");
    const timeout = (async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    }) as unknown as typeof fetch;
    expect((await submitToJoFotara("<x/>", credentials, { fetch: timeout })).outcome).toBe(
      "unknown",
    );
  });

  test("the connection test reads 403 as refused and 400 as accepted", async () => {
    expect((await testJoFotaraConnection(credentials, { fetch: mockFetch(403, "") })).status).toBe(
      "credentials_refused",
    );
    expect((await testJoFotaraConnection(credentials, { fetch: mockFetch(400, {}) })).status).toBe(
      "ok",
    );
    expect((await testJoFotaraConnection(credentials, { fetch: mockFetch(502, "") })).status).toBe(
      "inconclusive",
    );
  });
});
