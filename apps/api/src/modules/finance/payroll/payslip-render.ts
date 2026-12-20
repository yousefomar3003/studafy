/**
 * Payslips as PDF, one A4 page per person, in English, Arabic (right to left) or both on one page,
 * rendered by Studafy from the run's frozen lines with the same text painter as receipts
 * (../receipts/render.ts), so Arabic is shaped correctly. A run's bulk print is the same pages in
 * one document.
 *
 * The page shows the school, the month, the person, what they earned, what was deducted, the net pay,
 * and, as the school's payslip settings choose (payslip-settings.ts), the bank details, the
 * employer's statutory contributions apart (paid by the school, not taken from the salary), the
 * year-to-date totals and a note at the foot.
 *
 * The bilingual page reads left to right with the English label at the left edge, the value or
 * amount in the middle and the Arabic label at the right edge, the way payslips across the Gulf are
 * laid out.
 */

import { PDFDocument, rgb, StandardFonts } from "pdf-lib";

import { formatMinorUnits } from "../currency";
import {
  drawLogo,
  embedLogo,
  loadArabicFont,
  TextPainter,
  type TextStyle,
} from "../receipts/render";

import { presetArabicName } from "./settings";

import type { PayItem } from "./calculate";
import type { Letterhead } from "../../tenancy/identity/letterhead";
import type { PDFFont, PDFImage, PDFPage } from "pdf-lib";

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
  /** Since January of the month's year, this month included; null when not printed. */
  yearToDate?: { grossMinor: number; deductionsMinor: number; netMinor: number } | null;
}

/** What the school's payslip settings choose to print. */
export interface PayslipPrintOptions {
  showEmployerContributions: boolean;
  showBankDetails: boolean;
  showYearToDate: boolean;
  footerNote: string | null;
}

export type PayslipLocale = "en" | "ar" | "bilingual";

export const DEFAULT_PRINT_OPTIONS: PayslipPrintOptions = {
  showEmployerContributions: true,
  showBankDetails: true,
  showYearToDate: false,
  footerNote: null,
};

export interface PayslipDocument {
  locale: PayslipLocale;
  /** Absent: everything the payslip has always shown (DEFAULT_PRINT_OPTIONS). */
  options?: PayslipPrintOptions;
  schoolName: string;
  /**
   * Name(s) in the page's language (both on a bilingual page), address, phone and logo; without
   * it, `schoolName` alone.
   */
  letterhead?: Letterhead | null;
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
    yearToDate: "Year to date, {year}",
    ytdGross: "Gross pay",
    ytdDeductions: "Deductions",
    ytdNet: "Net pay",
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
    yearToDate: "المجموع منذ بداية عام {year}",
    ytdGross: "إجمالي الراتب",
    ytdDeductions: "الاقتطاعات",
    ytdNet: "صافي الراتب",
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

type LabelKey = Exclude<keyof (typeof PAYSLIP_LABELS)["en"], "codes">;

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

const ARABIC_LETTER = /[\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufeff]/;

/** The language a payslip prints in: the school's choice, else the reader's own. */
export function payslipLocale(
  setting: "reader" | "en" | "ar" | "bilingual",
  readerLocale: "en" | "ar",
): PayslipLocale {
  return setting === "reader" ? readerLocale : setting;
}

/**
 * Draws the page in one of three layouts. A one-language page starts every label at its reading
 * edge and puts amounts at the other; the bilingual page reads left to right, English label at the
 * left, the value or amount in the middle, the Arabic label at the right.
 */
class PayslipPainter {
  readonly margin = 48;
  readonly right: number;
  readonly top: number;
  readonly width: number;
  /** Bilingual: where values start, and the edge amounts end at. */
  private readonly valueX: number;
  private readonly amountEnd: number;
  readonly muted = rgb(0.38, 0.43, 0.5);
  readonly accent = rgb(0.15, 0.39, 0.92);

  constructor(
    private readonly page: PDFPage,
    private readonly ltr: TextPainter,
    private readonly rtl: TextPainter,
    readonly locale: PayslipLocale,
  ) {
    this.right = page.getWidth() - this.margin;
    this.top = page.getHeight() - this.margin - 10;
    this.width = this.right - this.margin;
    this.valueX = this.margin + 150;
    this.amountEnd = this.right - 170;
  }

  private painterFor(value: string): TextPainter {
    if (this.locale === "ar") return this.rtl;
    if (this.locale === "en") return this.ltr;
    return ARABIC_LETTER.test(value) ? this.rtl : this.ltr;
  }

  measure(value: string, style: TextStyle): number {
    return this.painterFor(value).width(value, style);
  }

  private drawAt(value: string, x: number, y: number, style: TextStyle) {
    this.painterFor(value).draw(value, x, y, style);
  }

  private rightAt(value: string, x: number, y: number, style: TextStyle) {
    this.drawAt(value, x - this.measure(value, style), y, style);
  }

  /** At the reading-start edge, `offset` in from it. */
  start(value: string, y: number, style: TextStyle, offset = 0) {
    if (this.locale === "ar") this.rightAt(value, this.right - offset, y, style);
    else this.drawAt(value, this.margin + offset, y, style);
  }

  /** Free text (a name the school typed): its own script's edge on a bilingual page. */
  free(value: string, y: number, style: TextStyle) {
    if (this.locale === "bilingual" && ARABIC_LETTER.test(value)) {
      this.rightAt(value, this.right, y, style);
    } else {
      this.start(value, y, style);
    }
  }

  /** The school's logo; returns the y of its bottom. */
  logo(image: PDFImage, at: { top: number; edge: number; rtl: boolean }): number {
    return drawLogo(this.page, image, at);
  }

  centre(value: string, y: number, style: TextStyle) {
    this.drawAt(value, (this.page.getWidth() - this.measure(value, style)) / 2, y, style);
  }

  /**
   * A label from PAYSLIP_LABELS. Bilingual: English at the left, Arabic at the right, on one line
   * when both fit with room between them, else Arabic on the next. Returns the height used beyond
   * the first line.
   */
  label(texts: { en: string; ar: string }, y: number, style: TextStyle): number {
    if (this.locale !== "bilingual") {
      this.start(texts[this.locale], y, style);
      return 0;
    }
    const overflow = this.labelOverflow(texts, style);
    this.drawAt(texts.en, this.margin, y, style);
    this.rightAt(texts.ar, this.right, y - overflow, style);
    return overflow;
  }

  /** How far below its first line a label's Arabic half goes: 0 when both fit on one line. */
  labelOverflow(texts: { en: string; ar: string }, style: TextStyle): number {
    if (this.locale !== "bilingual") return 0;
    const fits = this.measure(texts.en, style) + this.measure(texts.ar, style) + 24 <= this.width;
    return fits ? 0 : style.size + 4;
  }

  /** A fact's value, beside its label. */
  value(value: string, y: number, style: TextStyle) {
    if (this.locale === "bilingual") this.drawAt(value, this.valueX, y, style);
    else this.start(value, y, style, 150);
  }

  /** An amount: at the reading-end edge, or the middle column of a bilingual page. */
  amount(value: string, y: number, style: TextStyle) {
    if (this.locale === "bilingual") this.rightAt(value, this.amountEnd, y, style);
    else if (this.locale === "ar") this.drawAt(value, this.margin, y, style);
    else this.rightAt(value, this.right, y, style);
  }

  rule(y: number) {
    this.page.drawLine({
      start: { x: this.margin, y },
      end: { x: this.right, y },
      thickness: 1,
      color: rgb(0.86, 0.88, 0.91),
    });
  }

  /** `value` broken into lines no wider than the page's content, at most `maxLines`. */
  wrap(value: string, style: TextStyle, maxLines = 4): string[] {
    const lines: string[] = [];
    let line = "";
    for (const word of value.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && this.measure(next, style) > this.width) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    if (line) lines.push(line);
    return lines.slice(0, maxLines);
  }
}

/**
 * A row's name in each language. A statutory row carries the rule's Arabic name (000302); one
 * computed before that falls back to the preset's Arabic name. A name the school wrote in one
 * language only is printed as written.
 */
export function payItemNames(item: PayItem): { en: string; ar: string } | string {
  if (item.label) {
    const arabic =
      item.label_ar ?? (item.code === "statutory" ? presetArabicName(item.label) : null);
    return arabic ? { en: item.label, ar: arabic } : item.label;
  }
  return {
    en: PAYSLIP_LABELS.en.codes[item.code] ?? item.code,
    ar: PAYSLIP_LABELS.ar.codes[item.code] ?? item.code,
  };
}

function labelsOf(key: LabelKey): { en: string; ar: string } {
  return { en: PAYSLIP_LABELS.en[key], ar: PAYSLIP_LABELS.ar[key] };
}

function drawPage(
  painter: PayslipPainter,
  doc: PayslipDocument,
  slip: PayslipPage,
  logo: PDFImage | null,
): void {
  const options = doc.options ?? DEFAULT_PRINT_OPTIONS;
  const bilingual = doc.locale === "bilingual";
  const { margin, muted, accent } = painter;
  const money = (minor: number) =>
    `${formatMinorUnits(BigInt(minor), doc.minorUnit)} ${doc.currency}`;
  const item = (texts: { en: string; ar: string } | string, y: number, style: TextStyle) => {
    if (typeof texts === "string") {
      painter.free(texts, y, style);
      return 0;
    }
    return painter.label(texts, y, style);
  };

  let y = painter.top;
  // The logo at the far edge: right on an English or bilingual page, left on an Arabic one.
  const rtl = doc.locale === "ar";
  const logoBottom = logo
    ? painter.logo(logo, { top: y + 14, edge: rtl ? margin : painter.right, rtl })
    : y;
  const heading = (value: string, style: TextStyle) =>
    bilingual ? painter.centre(value, y, style) : painter.start(value, y, style);
  const [name, ...otherNames] = doc.letterhead?.names ?? [];
  heading(name || doc.schoolName, { size: 18, bold: true });
  for (const other of otherNames) {
    y -= 18;
    heading(other, { size: 12, bold: true });
  }
  if (doc.letterhead?.contact) {
    y -= 16;
    heading(doc.letterhead.contact, { size: 9, color: muted });
  }
  y = Math.min(y - 26, logoBottom - 18);
  const approved = doc.status === "approved" || doc.status === "paid";
  y -= painter.label(labelsOf(approved ? "title" : "draftTitle"), y, {
    size: 13,
    bold: true,
    color: accent,
  });
  y -= 12;
  painter.rule(y);
  y -= 22;

  // The month by name in each language: on a bilingual page the Arabic name sits by its label.
  painter.label(labelsOf("month"), y, { size: 10, color: muted });
  if (bilingual) {
    painter.value(monthLabel(doc.period, "en"), y, { size: 10 });
    painter.amount(monthLabel(doc.period, "ar"), y, { size: 10 });
  } else {
    painter.value(monthLabel(doc.period, doc.locale as "en" | "ar"), y, { size: 10 });
  }
  y -= 18;

  const facts: [LabelKey, string][] = [
    ["employee", slip.staffName],
    ["employeeNumber", slip.employeeNumber],
  ];
  if (options.showBankDetails && slip.bankName) facts.push(["bank", slip.bankName]);
  if (options.showBankDetails && slip.iban) facts.push(["iban", maskIban(slip.iban)]);
  if (slip.daysPaid < slip.daysInPeriod) {
    facts.push(["daysPaid", `${slip.daysPaid} / ${slip.daysInPeriod}`]);
  }
  if (doc.paidOn) facts.push(["paidOn", doc.paidOn]);
  for (const [key, value] of facts) {
    painter.label(labelsOf(key), y, { size: 10, color: muted });
    painter.value(value, y, { size: 10 });
    y -= 18;
  }

  const section = (title: LabelKey, items: PayItem[], totalLabel: LabelKey, total: number) => {
    y -= 10;
    y -= painter.label(labelsOf(title), y, { size: 11, bold: true });
    y -= 6;
    painter.rule(y);
    y -= 16;
    if (items.length === 0) {
      painter.label(labelsOf("none"), y, { size: 10, color: muted });
      y -= 16;
    }
    for (const entry of items) {
      y -= item(payItemNames(entry), y, { size: 10 });
      painter.amount(money(entry.amount_minor), y, { size: 10 });
      y -= 16;
    }
    painter.rule(y + 6);
    y -= 6;
    y -= painter.label(labelsOf(totalLabel), y, { size: 10, bold: true });
    painter.amount(money(total), y, { size: 10, bold: true });
    y -= 18;
  };

  section("earnings", slip.earnings, "totalEarnings", slip.grossMinor);
  section("deductions", slip.deductions, "totalDeductions", slip.deductionsMinor);

  y -= 6;
  y -= painter.label(labelsOf("netPay"), y, { size: 13, bold: true, color: accent });
  painter.amount(money(slip.netMinor), y, { size: bilingual ? 14 : 16, bold: true });
  y -= 24;

  if (options.showEmployerContributions && slip.employerContributions.length > 0) {
    section("employer", slip.employerContributions, "totalEmployer", slip.employerMinor);
  }

  if (options.showYearToDate && slip.yearToDate) {
    const year = doc.period.slice(0, 4);
    y -= 10;
    y -= painter.label(
      {
        en: PAYSLIP_LABELS.en.yearToDate.replace("{year}", year),
        ar: PAYSLIP_LABELS.ar.yearToDate.replace("{year}", year),
      },
      y,
      { size: 11, bold: true },
    );
    y -= 6;
    painter.rule(y);
    y -= 16;
    const totals: [LabelKey, number][] = [
      ["ytdGross", slip.yearToDate.grossMinor],
      ["ytdDeductions", slip.yearToDate.deductionsMinor],
      ["ytdNet", slip.yearToDate.netMinor],
    ];
    for (const [key, minor] of totals) {
      painter.label(labelsOf(key), y, { size: 10 });
      painter.amount(money(minor), y, { size: 10 });
      y -= 16;
    }
  }

  // The foot of the page: when it was issued, a rule above it, and the school's note above that.
  const date = doc.generatedAt.toISOString().slice(0, 10);
  const footerStyle = { size: 8, color: muted };
  const footer = {
    en: PAYSLIP_LABELS.en.footer.replace("{date}", date),
    ar: PAYSLIP_LABELS.ar.footer.replace("{date}", date),
  };
  const footerY = margin + painter.labelOverflow(footer, footerStyle);
  painter.label(footer, footerY, footerStyle);
  const ruleY = footerY + 18;
  painter.rule(ruleY);
  if (options.footerNote) {
    const noteStyle = { size: 9 };
    const lines = painter.wrap(options.footerNote, noteStyle);
    lines.forEach((line, index) => {
      painter.free(line, ruleY + 10 + (lines.length - 1 - index) * 12, noteStyle);
    });
  }
}

export async function renderPayslipsPdf(doc: PayslipDocument): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Payslips ${doc.period}`);
  pdf.setCreator("Studafy");
  pdf.setCreationDate(doc.generatedAt);
  const latin: PDFFont = await pdf.embedFont(StandardFonts.Helvetica);
  const latinBold: PDFFont = await pdf.embedFont(StandardFonts.HelveticaBold);
  const arabic = await loadArabicFont();
  // Embedded once and drawn on every page.
  const logo = await embedLogo(pdf, doc.letterhead?.logo);
  for (const slip of doc.pages) {
    const page = pdf.addPage([595, 842]);
    const painter = new PayslipPainter(
      page,
      new TextPainter(page, latin, latinBold, arabic, false),
      new TextPainter(page, latin, latinBold, arabic, true),
      doc.locale,
    );
    drawPage(painter, doc, slip, logo);
  }
  return pdf.save();
}
