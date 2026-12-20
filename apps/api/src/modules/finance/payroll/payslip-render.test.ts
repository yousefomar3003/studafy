import { inflateSync } from "node:zlib";

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";
import { PDFDocument } from "pdf-lib";

import { payItemNames, payslipLocale, renderPayslipsPdf } from "./payslip-render";

import type { PayslipDocument, PayslipPrintOptions } from "./payslip-render";

const SLIP: PayslipDocument["pages"][number] = {
  staffName: "Lina Haddad",
  employeeNumber: "EMP-001",
  bankName: "Arab Bank",
  iban: "JO71ARAB1200000000123456789012",
  daysInPeriod: 30,
  daysPaid: 30,
  earnings: [
    { code: "basic", label: null, amount_minor: 800_000 },
    { code: "housing", label: null, amount_minor: 80_000 },
  ],
  deductions: [{ code: "statutory", label: "Social Security", amount_minor: 66_000 }],
  employerContributions: [{ code: "statutory", label: "Social Security", amount_minor: 125_400 }],
  grossMinor: 880_000,
  deductionsMinor: 66_000,
  netMinor: 814_000,
  employerMinor: 125_400,
  yearToDate: { grossMinor: 9_680_000, deductionsMinor: 726_000, netMinor: 8_954_000 },
};

function documentWith(
  locale: PayslipDocument["locale"],
  options?: Partial<PayslipPrintOptions>,
): PayslipDocument {
  return {
    locale,
    options: options && {
      showEmployerContributions: true,
      showBankDetails: true,
      showYearToDate: false,
      footerNote: null,
      ...options,
    },
    schoolName: "Amman Model School",
    period: "2026-11",
    status: "paid",
    paidOn: "2026-11-30",
    currency: "JOD",
    minorUnit: 3,
    pages: [SLIP],
    generatedAt: new Date("2026-12-01T08:00:00Z"),
  };
}

/**
 * The Latin text a PDF draws: pdf-lib writes each Helvetica string as a hex string shown with Tj,
 * inside flate-compressed content streams. (Arabic is drawn as glyph outlines, never text.)
 */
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

describe("payslip PDF", () => {
  test("without settings it shows what it always has: bank details and employer contributions", async () => {
    const text = latinText(await renderPayslipsPdf(documentWith("en")));
    expect(text).toContain("Payslip");
    expect(text).toContain("Lina Haddad");
    expect(text).toContain("Arab Bank");
    expect(text).toContain("****9012");
    expect(text).toContain("Employer contributions (paid by the school, not deducted from pay)");
    expect(text).not.toContain("Year to date");
  });

  test("the settings hide the bank details and the employer's share, and add year to date and a note", async () => {
    const text = latinText(
      await renderPayslipsPdf(
        documentWith("en", {
          showBankDetails: false,
          showEmployerContributions: false,
          showYearToDate: true,
          footerNote: "Questions about your salary? Contact the HR office, extension 204.",
        }),
      ),
    );
    expect(text).not.toContain("Arab Bank");
    expect(text).not.toContain("****9012");
    expect(text).not.toContain("Employer contributions");
    expect(text).toContain("Year to date, 2026");
    expect(text).toContain("8954.000 JOD");
    expect(text).toContain("Contact the HR office, extension 204.");
  });

  test("a long note wraps instead of running off the page", async () => {
    const note = Array.from({ length: 30 }, (_, index) => `word${index}`).join(" ");
    const text = latinText(await renderPayslipsPdf(documentWith("en", { footerNote: note })));
    const lines = text.split("\n").filter((line) => line.includes("word"));
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(" ")).toBe(note);
  });

  test("Arabic, bilingual and English pages; one page per person", async () => {
    const arabic = latinText(await renderPayslipsPdf(documentWith("ar")));
    // Labels are Arabic outlines; only names and amounts are Latin text.
    expect(arabic).not.toContain("Net pay");
    expect(arabic).toContain("814.000 JOD");

    const bilingual = await renderPayslipsPdf({
      ...documentWith("bilingual", { showYearToDate: true }),
      pages: [SLIP, { ...SLIP, staffName: "Omar Khalil" }],
    });
    const text = latinText(bilingual);
    expect(text).toContain("Net pay");
    expect(text).toContain("Year to date, 2026");
    expect(text).toContain("Omar Khalil");
    expect((await PDFDocument.load(bilingual)).getPageCount()).toBe(2);
  });

  test("the letterhead: logo on every page, both names on a bilingual page, address and phone", async () => {
    const png = Uint8Array.from(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      ),
    );
    const pdf = await renderPayslipsPdf({
      ...documentWith("bilingual"),
      pages: [SLIP, { ...SLIP, staffName: "Omar Khalil" }],
      letterhead: {
        names: ["Al Noor School", "مدرسة النور"],
        contact: "Khalda, Amman - +962 6 555 0100",
        logo: { format: "png", bytes: png },
      },
    });
    const text = latinText(pdf);
    expect(text).toContain("Al Noor School");
    expect(text).not.toContain("Amman Model School");
    expect(text).toContain("Khalda, Amman - +962 6 555 0100");
    // Embedded once (as many image objects as a one-page payslip holds) and drawn on both pages.
    const imageObjects = (bytes: Uint8Array) =>
      Buffer.from(bytes).toString("latin1").split("/Subtype /Image").length - 1;
    const onePage = await renderPayslipsPdf({
      ...documentWith("en"),
      letterhead: { names: ["Al Noor School"], contact: null, logo: { format: "png", bytes: png } },
    });
    expect(imageObjects(onePage)).toBeGreaterThan(0);
    expect(imageObjects(pdf)).toBe(imageObjects(onePage));
    const loaded = await PDFDocument.load(pdf);
    for (const page of loaded.getPages()) {
      expect(page.node.Resources()?.toString()).toContain("/XObject");
    }

    // A logo that cannot be read is left off.
    const broken = await renderPayslipsPdf({
      ...documentWith("ar"),
      letterhead: { names: ["مدرسة النور"], contact: null, logo: { format: "jpeg", bytes: png } },
    });
    expect(Buffer.from(broken).toString("latin1")).not.toContain("/Subtype /Image");
  });

  test("social security is named in Arabic: the rule's own name, else the preset's", () => {
    const row = { code: "statutory", amount_minor: 1 };
    expect(payItemNames({ ...row, label: "SSC", label_ar: "الضمان" })).toEqual({
      en: "SSC",
      ar: "الضمان",
    });
    // Computed before rules had an Arabic name: the presets are still named in Arabic.
    expect(payItemNames({ ...row, label: "Social Security" })).toEqual({
      en: "Social Security",
      ar: "الضمان الاجتماعي",
    });
    expect(payItemNames({ ...row, label: "GOSI (Saudi nationals)" })).toEqual({
      en: "GOSI (Saudi nationals)",
      ar: "التأمينات الاجتماعية للسعوديين",
    });
    // A name the school wrote in one language only prints as written.
    expect(payItemNames({ ...row, label: "Teachers' fund" })).toBe("Teachers' fund");
    expect(payItemNames({ code: "basic", label: null, amount_minor: 1 })).toEqual({
      en: "Basic salary",
      ar: "الراتب الأساسي",
    });
  });

  test("the language setting: the reader's own unless the school fixes one", () => {
    expect(payslipLocale("reader", "ar")).toBe("ar");
    expect(payslipLocale("reader", "en")).toBe("en");
    expect(payslipLocale("en", "ar")).toBe("en");
    expect(payslipLocale("bilingual", "en")).toBe("bilingual");
  });
});
