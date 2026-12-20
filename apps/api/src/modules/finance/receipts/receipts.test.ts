import { inflateSync } from "node:zlib";

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";
import { PDFDocument } from "pdf-lib";

import { renderInvoicePdf, renderReceiptPdf, renderRefundReceiptPdf } from "./render";

import type { Letterhead } from "../../tenancy/identity/letterhead";

/** A 1x1 PNG, as a school logo. */
const PNG_1X1 = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  ),
);

const LETTERHEAD: Letterhead = {
  names: ["Al Noor School"],
  contact: "Wasfi Al-Tal St. 15, Khalda, Amman - +962 6 555 0100",
  logo: { format: "png", bytes: PNG_1X1 },
};

/** The Latin text a PDF draws (Helvetica hex strings in its flate-compressed content streams). */
function latinText(pdf: Uint8Array): string {
  const raw = Buffer.from(pdf);
  const out: string[] = [];
  let at = 0;
  for (;;) {
    const start = raw.indexOf("stream", at, "latin1");
    if (start < 0) break;
    const bodyStart = start + (raw[start + 6] === 0x0d ? 8 : 7);
    const end = raw.indexOf("endstream", bodyStart, "latin1");
    if (end < 0) break;
    const body = raw.subarray(bodyStart, end);
    let content: string;
    try {
      content = inflateSync(body).toString("latin1");
    } catch {
      content = body.toString("latin1");
    }
    for (const match of content.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) {
      out.push(Buffer.from(match[1]!, "hex").toString("latin1"));
    }
    at = end + 9;
  }
  return out.join("\n");
}

/** How many image objects the PDF holds (a PNG with transparency adds its alpha mask as one). */
const images = (pdf: Uint8Array) =>
  Buffer.from(pdf).toString("latin1").split("/Subtype /Image").length - 1;

describe("renderReceiptPdf", () => {
  const input = {
    schoolName: "Studafy Demo Academy",
    taxRegistrationNumber: null,
    receiptNumber: "ACC-PAY-2026-00004",
    paymentDate: "2026-10-26",
    status: "confirmed" as const,
    admissionNumber: "SDA-2024-001",
    invoiceId: "ACC-SINV-2026-00007",
    amount: "300.000",
    currency: "JOD",
    paymentMode: "cash" as "cash" | "cheque",
    referenceNo: null as string | null,
    referenceDate: null as string | null,
    draweeBank: null as string | null,
    recordedBy: null as string | null,
    generatedAt: new Date("2026-10-26T12:00:00Z"),
    familyName: null,
  };

  test("renders an English receipt", async () => {
    const pdf = await renderReceiptPdf({ ...input, locale: "en", studentName: "Adam Fares" });
    expect(new TextDecoder().decode(pdf.subarray(0, 5))).toBe("%PDF-");
  });

  test("renders an Arabic receipt with Arabic and Latin text mixed", async () => {
    const pdf = await renderReceiptPdf({
      ...input,
      locale: "ar",
      studentName: "آدم فارس",
      familyName: "عائلة باسل فارس",
    });
    expect(new TextDecoder().decode(pdf.subarray(0, 5))).toBe("%PDF-");
  });

  test("renders the school's tax registration number and a reversed payment in both languages", async () => {
    for (const locale of ["en", "ar"] as const) {
      const pdf = await renderReceiptPdf({
        ...input,
        locale,
        studentName: "Adam Fares",
        taxRegistrationNumber: "100234567800003",
        status: "reversed",
      });
      expect(new TextDecoder().decode(pdf.subarray(0, 5))).toBe("%PDF-");
    }
  });

  test("renders a provisional cheque receipt with its cheque details and cashier in both languages", async () => {
    for (const locale of ["en", "ar"] as const) {
      const pdf = await renderReceiptPdf({
        ...input,
        locale,
        studentName: locale === "ar" ? "آدم فارس" : "Adam Fares",
        status: "pending",
        paymentMode: "cheque",
        referenceNo: "004512",
        referenceDate: "2026-12-31",
        draweeBank: locale === "ar" ? "البنك العربي" : "Arab Bank",
        recordedBy: locale === "ar" ? "سارة محمود" : "Sara Mahmoud",
      });
      expect(new TextDecoder().decode(pdf.subarray(0, 5))).toBe("%PDF-");
      // The PDF's metadata title says the receipt is provisional (pending ERPNext's confirmation).
      const document = await PDFDocument.load(pdf);
      expect(document.getTitle()).toBe(`Payment receipt (provisional) ${input.receiptNumber}`);
    }
  });

  test("draws the invoice's e-invoice QR once the tax authority accepted it, in both languages", async () => {
    for (const locale of ["en", "ar"] as const) {
      const plain = await renderReceiptPdf({ ...input, locale, studentName: "Adam Fares" });
      const withQr = await renderReceiptPdf({
        ...input,
        locale,
        studentName: "Adam Fares",
        einvoiceQr: "AQ1Kb3JkYW4gQ29tcGFueQIJODAwMDUxNAMKMjAyMi0wOS0yNwQHMTMwLjY4MA==",
      });
      expect(new TextDecoder().decode(withQr.subarray(0, 5))).toBe("%PDF-");
      // The QR's modules are drawn as vector squares: the page grows by hundreds of them.
      expect(withQr.length).toBeGreaterThan(plain.length + 2_000);
    }
  });

  test("prints the letterhead: the logo, the name in the page's language, address and phone", async () => {
    const plain = await renderReceiptPdf({ ...input, locale: "en", studentName: "Adam Fares" });
    expect(images(plain)).toBe(0);
    expect(latinText(plain)).toContain("Studafy Demo Academy");

    const pdf = await renderReceiptPdf({
      ...input,
      locale: "en",
      studentName: "Adam Fares",
      letterhead: LETTERHEAD,
    });
    expect(images(pdf)).toBeGreaterThan(0);
    const text = latinText(pdf);
    expect(text).toContain("Al Noor School");
    expect(text).not.toContain("Studafy Demo Academy");
    expect(text).toContain("Wasfi Al-Tal St. 15, Khalda, Amman - +962 6 555 0100");

    // Arabic: the Arabic name (drawn as outlines), the logo at the left edge.
    const arabic = await renderReceiptPdf({
      ...input,
      locale: "ar",
      studentName: "آدم فارس",
      letterhead: { ...LETTERHEAD, names: ["مدرسة النور"] },
    });
    expect(images(arabic)).toBeGreaterThan(0);
    expect(latinText(arabic)).toContain("+962 6 555 0100");
  });

  test("a logo pdf-lib cannot read is left off; the receipt still prints", async () => {
    const pdf = await renderReceiptPdf({
      ...input,
      locale: "en",
      studentName: "Adam Fares",
      letterhead: { ...LETTERHEAD, logo: { format: "png", bytes: Uint8Array.from([1, 2, 3]) } },
    });
    expect(new TextDecoder().decode(pdf.subarray(0, 5))).toBe("%PDF-");
    expect(images(pdf)).toBe(0);
    expect(latinText(pdf)).toContain("Al Noor School");
  });

  test("the refund receipt and the invoice share the letterhead", async () => {
    const refund = await renderRefundReceiptPdf({
      locale: "en",
      schoolName: "Studafy Demo Academy",
      letterhead: LETTERHEAD,
      taxRegistrationNumber: null,
      receiptNumber: "ACC-JV-2026-00001",
      refundDate: "2026-11-02",
      studentName: "Adam Fares",
      admissionNumber: "SDA-2024-001",
      familyName: null,
      invoiceId: "ACC-SINV-2026-00007",
      paidOutAmount: "50.000",
      refundAmount: "50.000",
      currency: "JOD",
      payoutMode: "cash",
      reason: "overpayment",
      notes: null,
      generatedAt: new Date("2026-11-02T12:00:00Z"),
    });
    const invoice = await renderInvoicePdf({
      locale: "en",
      schoolName: "Studafy Demo Academy",
      letterhead: LETTERHEAD,
      taxRegistrationNumber: null,
      invoiceNumber: "ACC-SINV-2026-00007",
      issuedDate: "2026-09-01",
      dueDate: "2026-09-30",
      periodTitle: null,
      studentName: "Adam Fares",
      admissionNumber: "SDA-2024-001",
      familyName: null,
      currency: "JOD",
      lines: [{ name: "Tuition", amount: "300.000" }],
      grossAmount: "300.000",
      discountAmount: null,
      taxAmount: null,
      totalAmount: "300.000",
      paidAmount: "0.000",
      outstandingAmount: "300.000",
      instalments: [],
      status: "upcoming",
      generatedAt: new Date("2026-09-01T12:00:00Z"),
    });
    for (const pdf of [refund, invoice]) {
      expect(images(pdf)).toBeGreaterThan(0);
      expect(latinText(pdf)).toContain("Wasfi Al-Tal St. 15, Khalda, Amman - +962 6 555 0100");
    }
  });
});
