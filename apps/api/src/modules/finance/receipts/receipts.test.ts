// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";
import { PDFDocument } from "pdf-lib";

import { renderReceiptPdf } from "./render";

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
});
