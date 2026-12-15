/**
 * Payslips as PDF, one A4 page per person, in English or Arabic (right to left), rendered by Studafy
 * from the run's frozen lines with the same text painter as receipts (../receipts/render.ts), so
 * Arabic is shaped correctly. A run's bulk print is the same pages in one document.
 *
 * The page shows the school, the month, the person, what they earned, what was deducted, the net pay,
 * and the employer's statutory contributions apart: paid by the school, not taken from the salary.
 */

import { PDFDocument, rgb, StandardFonts } from "pdf-lib";

import { formatMinorUnits } from "../currency";
import { loadArabicFont, TextPainter, type TextStyle } from "../receipts/render";

import type { PayItem } from "./calculate";
import type { PDFPage } from "pdf-lib";

export interface PayslipPage {
  staffName: string;
  employeeNumber: string;
  bankName: string | null;
  iban: string | null;
  daysInPeriod: number;
  daysPaid: number;
  earnings: PayItem[];
  deductions: PayItem[];
  employerContributions: PayItem[];
  grossMinor: number;
  deductionsMinor: number;
  netMinor: number;
  employerMinor: number;
}

export interface PayslipDocument {
  locale: "en" | "ar";
  schoolName: string;
  /** "YYYY-MM". */
  period: string;
  status: "draft" | "approved" | "paid" | "cancelled";
  paidOn: string | null;
  currency: string;
  minorUnit: number;
  pages: PayslipPage[];
  generatedAt: Date;
}

export const PAYSLIP_LABELS = {
  en: {
    title: "Payslip",
    draftTitle: "Payslip (draft, not approved)",
    month: "Month",
    employee: "Employee",
    employeeNumber: "Employee number",
    bank: "Bank",
    iban: "IBAN",
    daysPaid: "Days paid",
    paidOn: "Paid on",
    earnings: "Earnings",
    deductions: "Deductions",
    totalEarnings: "Total earnings",
    totalDeductions: "Total deductions",
    netPay: "Net pay",
    employer: "Employer contributions (paid by the school, not deducted from pay)",
    totalEmployer: "Total employer contributions",
    none: "None",
    codes: {
      basic: "Basic salary",
      housing: "Housing allowance",
      transport: "Transport allowance",
      other: "Other allowance",
      overtime: "Overtime",
      bonus: "Bonus",
      other_addition: "Other addition",
      income_tax: "Income tax",
      recurring: "Deduction",
      absence: "Absence",
      advance_recovery: "Salary advance recovery",
      other_deduction: "Other deduction",
      statutory: "Social security",
    } as Record<string, string>,
    footer: "Issued by Studafy on {date}. Keep this payslip for your records.",
  },
  ar: {
    title: "قسيمة راتب",
    draftTitle: "قسيمة راتب مسودة غير معتمدة",
    month: "الشهر",
    employee: "الموظف",
    employeeNumber: "الرقم الوظيفي",
    bank: "البنك",
    iban: "رقم الآيبان",
    daysPaid: "الأيام المدفوعة",
    paidOn: "تاريخ الدفع",
    earnings: "الاستحقاقات",
    deductions: "الاقتطاعات",
    totalEarnings: "إجمالي الاستحقاقات",
    totalDeductions: "إجمالي الاقتطاعات",
    netPay: "صافي الراتب",
    // No brackets: the Arabic font has no glyphs for them (see ../receipts/render.ts).
    employer: "مساهمات صاحب العمل تدفعها المدرسة ولا تقتطع من الراتب",
    totalEmployer: "إجمالي مساهمات صاحب العمل",
    none: "لا يوجد",
    codes: {
      basic: "الراتب الأساسي",
      housing: "بدل سكن",
      transport: "بدل مواصلات",
      other: "بدل آخر",
      overtime: "عمل إضافي",
      bonus: "مكافأة",
      other_addition: "إضافة أخرى",
      income_tax: "ضريبة الدخل",
      recurring: "اقتطاع",
      absence: "غياب",
      advance_recovery: "استرداد سلفة",
      other_deduction: "اقتطاع آخر",
      statutory: "الضمان الاجتماعي",
    } as Record<string, string>,
    footer: "صدر عن Studafy بتاريخ {date}. يرجى الاحتفاظ بهذه القسيمة.",
  },
} as const;

/** The month in the reader's language, with Latin digits: "November 2026", "نوفمبر 2026". */
export function monthLabel(period: string, locale: "en" | "ar"): string {
  const [year, month] = period.split("-").map(Number);
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn" : "en", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year!, month! - 1, 1)));
}

/** Only the last four characters of an IBAN on paper. */
export function maskIban(iban: string): string {
  return `****${iban.slice(-4)}`;
}

function itemLabel(item: PayItem, locale: "en" | "ar"): string {
  return item.label ?? PAYSLIP_LABELS[locale].codes[item.code] ?? item.code;
}

async function drawPage(
  page: PDFPage,
  painter: TextPainter,
  doc: PayslipDocument,
  slip: PayslipPage,
): Promise<void> {
  const rtl = doc.locale === "ar";
  const labels = PAYSLIP_LABELS[doc.locale];
  const margin = 48;
  const right = page.getWidth() - margin;
  const muted = rgb(0.38, 0.43, 0.5);
  const accent = rgb(0.15, 0.39, 0.92);
  const money = (minor: number) =>
    `${formatMinorUnits(BigInt(minor), doc.minorUnit)} ${doc.currency}`;
  const rule = (y: number) =>
    page.drawLine({
      start: { x: margin, y },
      end: { x: right, y },
      thickness: 1,
      color: rgb(0.86, 0.88, 0.91),
    });
  /** At the reading-start edge, `offset` in from it. */
  const start = (value: string, y: number, style: TextStyle & { offset?: number }) => {
    const offset = style.offset ?? 0;
    const x = rtl ? right - offset - painter.width(value, style) : margin + offset;
    painter.draw(value, x, y, style);
  };
  /** At the reading-end edge (amounts). */
  const end = (value: string, y: number, style: TextStyle) => {
    const x = rtl ? margin : right - painter.width(value, style);
    painter.draw(value, x, y, style);
  };

  let y = page.getHeight() - margin - 10;
  start(doc.schoolName, y, { size: 18, bold: true });
  y -= 26;
  const approved = doc.status === "approved" || doc.status === "paid";
  start(approved ? labels.title : labels.draftTitle, y, { size: 13, bold: true, color: accent });
  y -= 12;
  rule(y);
  y -= 22;

  const facts: [string, string][] = [
    [labels.month, monthLabel(doc.period, doc.locale)],
    [labels.employee, slip.staffName],
    [labels.employeeNumber, slip.employeeNumber],
  ];
  if (slip.bankName) facts.push([labels.bank, slip.bankName]);
  if (slip.iban) facts.push([labels.iban, maskIban(slip.iban)]);
  if (slip.daysPaid < slip.daysInPeriod) {
    facts.push([labels.daysPaid, `${slip.daysPaid} / ${slip.daysInPeriod}`]);
  }
  if (doc.paidOn) facts.push([labels.paidOn, doc.paidOn]);
  for (const [label, value] of facts) {
    start(label, y, { size: 10, color: muted });
    start(value, y, { size: 10, offset: 150 });
    y -= 18;
  }

  const section = (title: string, items: PayItem[], totalLabel: string, total: number) => {
    y -= 10;
    start(title, y, { size: 11, bold: true });
    y -= 6;
    rule(y);
    y -= 16;
    if (items.length === 0) {
      start(labels.none, y, { size: 10, color: muted });
      y -= 16;
    }
    for (const item of items) {
      start(itemLabel(item, doc.locale), y, { size: 10 });
      end(money(item.amount_minor), y, { size: 10 });
      y -= 16;
    }
    rule(y + 6);
    y -= 6;
    start(totalLabel, y, { size: 10, bold: true });
    end(money(total), y, { size: 10, bold: true });
    y -= 18;
  };

  section(labels.earnings, slip.earnings, labels.totalEarnings, slip.grossMinor);
  section(labels.deductions, slip.deductions, labels.totalDeductions, slip.deductionsMinor);

  y -= 6;
  start(labels.netPay, y, { size: 13, bold: true, color: accent });
  end(money(slip.netMinor), y, { size: 16, bold: true });
  y -= 24;

  if (slip.employerContributions.length > 0) {
    section(labels.employer, slip.employerContributions, labels.totalEmployer, slip.employerMinor);
  }

  rule(margin + 18);
  start(labels.footer.replace("{date}", doc.generatedAt.toISOString().slice(0, 10)), margin, {
    size: 8,
    color: muted,
  });
}

export async function renderPayslipsPdf(doc: PayslipDocument): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Payslips ${doc.period}`);
  pdf.setCreator("Studafy");
  pdf.setCreationDate(doc.generatedAt);
  const latin = await pdf.embedFont(StandardFonts.Helvetica);
  const latinBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const arabic = await loadArabicFont();
  for (const slip of doc.pages) {
    const page = pdf.addPage([595, 842]);
    await drawPage(
      page,
      new TextPainter(page, latin, latinBold, arabic, doc.locale === "ar"),
      doc,
      slip,
    );
  }
  return pdf.save();
}
