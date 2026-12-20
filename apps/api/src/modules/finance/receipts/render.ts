/**
 * A payment receipt, or a refund receipt, as a one-page PDF rendered by Studafy from the finance
 * cache. The refund receipt is for money handed back to a family (most often in cash), with lines
 * for the guardian who receives it and the staff member who pays it to sign.
 *
 * Not ERPNext's own print format: that needs ERPNext's PDF renderer to reach the school's site over
 * its own hostname, which fails wherever that name does not resolve from inside the ERPNext
 * container, and a parent's app cannot authenticate to ERPNext at all. Rendering here means the
 * receipt is available exactly when the payment is in the cache, in the reader's language.
 *
 * Latin text is ordinary PDF text in Helvetica. Arabic is laid out by fontkit with Noto Sans Arabic
 * (shaping, right-to-left order, and the GPOS offsets that place each letter's dots) and each glyph
 * is drawn as a vector path. Embedding the font instead does not work: pdf-lib cannot embed a WOFF
 * font program, and it draws glyphs by advance width alone, so the dots this font positions as
 * separate marks would land in the wrong place.
 */

import notoSansArabic from "@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff" with { type: "file" };
import * as fontkitModule from "@pdf-lib/fontkit";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { encode as encodeQr } from "uqr";

import type { Letterhead, LetterheadLogo } from "../../tenancy/identity/letterhead";
import type { PDFFont, PDFImage, PDFPage, RGB } from "pdf-lib";

export interface ReceiptInput {
  locale: "en" | "ar";
  schoolName: string;
  /** Name in the page's language, address, phone and logo; without it, `schoolName` alone. */
  letterhead?: Letterhead | null;
  /** The school's tax registration number (VAT settings), when it has one. */
  taxRegistrationNumber: string | null;
  receiptNumber: string;
  paymentDate: string;
  status: "pending" | "confirmed" | "failed" | "reversed";
  studentName: string;
  admissionNumber: string;
  familyName: string | null;
  invoiceId: string | null;
  amount: string;
  currency: string;
  paymentMode: "cash" | "bank_transfer" | "card_external" | "cheque" | null;
  /** Cheque number, or the bank or terminal reference. */
  referenceNo: string | null;
  /** Date on the cheque or reference; a cheque's may be later than the payment date. */
  referenceDate: string | null;
  /** The bank a cheque is drawn on. */
  draweeBank: string | null;
  /** The staff member who recorded the payment (the cashier). */
  recordedBy: string | null;
  /** The paid invoice's government e-invoice QR (000301), once the tax authority accepted it. */
  einvoiceQr?: string | null;
  generatedAt: Date;
}

/** A refund the school handed back to a family (settlement paid_out). */
export interface RefundReceiptInput {
  locale: "en" | "ar";
  schoolName: string;
  letterhead?: Letterhead | null;
  taxRegistrationNumber: string | null;
  /** The ERPNext journal entry that recorded the refund and the payout. */
  receiptNumber: string;
  /** The school-local date the refund was paid out. */
  refundDate: string;
  studentName: string;
  admissionNumber: string;
  familyName: string | null;
  invoiceId: string;
  /** What was handed back, and the whole refund it is part of (more when some was credited). */
  paidOutAmount: string;
  refundAmount: string;
  currency: string;
  payoutMode: "cash" | "bank_transfer" | "card_external" | "cheque";
  reason:
    | "overpayment"
    | "withdrawal"
    | "discount_adjustment"
    | "error_correction"
    | "write_off"
    | "bounced_cheque";
  notes: string | null;
  generatedAt: Date;
}

const LABELS = {
  en: {
    title: "Payment receipt",
    provisionalTitle: "Payment receipt (provisional)",
    taxRegistration: "Tax registration number",
    einvoiceQr: "Invoice e-invoicing QR (JoFotara)",
    receiptNumber: "Receipt number",
    date: "Payment date",
    student: "Student",
    admission: "Admission number",
    family: "Family",
    invoice: "Invoice",
    method: "Payment method",
    chequeNumber: "Cheque number",
    chequeDate: "Cheque date",
    draweeBank: "Drawn on",
    reference: "Reference",
    referenceDate: "Reference date",
    recordedBy: "Cashier",
    status: "Status",
    amount: "Amount received",
    modes: {
      cash: "Cash",
      bank_transfer: "Bank transfer",
      card_external: "Card",
      cheque: "Cheque",
    },
    statuses: {
      pending: "Recorded — awaiting confirmation",
      confirmed: "Confirmed",
      failed: "Not completed",
      reversed: "Reversed — this payment was cancelled",
    },
    footer: "Issued by Studafy on {date}. Keep this receipt for your records.",
  },
  ar: {
    title: "إيصال دفع",
    provisionalTitle: "إيصال دفع مؤقت",
    taxRegistration: "الرقم الضريبي",
    einvoiceQr: "رمز الفوترة الإلكترونية للفاتورة (جو فوترة)",
    receiptNumber: "رقم الإيصال",
    date: "تاريخ الدفع",
    student: "الطالب",
    admission: "الرقم المدرسي",
    family: "العائلة",
    invoice: "الفاتورة",
    method: "طريقة الدفع",
    chequeNumber: "رقم الشيك",
    chequeDate: "تاريخ الشيك",
    draweeBank: "البنك المسحوب عليه",
    reference: "الرقم المرجعي",
    referenceDate: "تاريخ المرجع",
    recordedBy: "أمين الصندوق",
    status: "الحالة",
    amount: "المبلغ المستلم",
    modes: { cash: "نقدًا", bank_transfer: "تحويل بنكي", card_external: "بطاقة", cheque: "شيك" },
    statuses: {
      pending: "مسجّلة — بانتظار التأكيد",
      confirmed: "مؤكدة",
      failed: "لم تكتمل",
      reversed: "مُلغاة — أُلغيت هذه الدفعة",
    },
    footer: "صدر عن Studafy بتاريخ {date}. يرجى الاحتفاظ بهذا الإيصال.",
  },
} as const;

const REFUND_LABELS = {
  en: {
    title: "Refund receipt",
    amount: "Amount handed back",
    date: "Refund date",
    refundTotal: "Refund total",
    method: "Paid back by",
    reason: "Reason",
    notes: "Notes",
    reasons: {
      overpayment: "Overpayment",
      withdrawal: "Withdrawal",
      discount_adjustment: "Discount adjustment",
      error_correction: "Error correction",
      write_off: "Write-off",
      bounced_cheque: "Bounced cheque",
    },
    receivedBy: "Received by (parent or guardian): name and signature",
    paidBy: "Paid by (school): name and signature",
    footer: "Issued by Studafy on {date}. Keep this receipt for your records.",
  },
  ar: {
    title: "إيصال استرداد",
    amount: "المبلغ المُعاد",
    date: "تاريخ الاسترداد",
    refundTotal: "إجمالي الاسترداد",
    method: "طريقة الإعادة",
    reason: "السبب",
    notes: "ملاحظات",
    reasons: {
      overpayment: "دفعة زائدة",
      withdrawal: "انسحاب",
      discount_adjustment: "تعديل خصم",
      error_correction: "تصحيح خطأ",
      write_off: "شطب",
      bounced_cheque: "شيك مرتجع",
    },
    // No brackets or colon inside an Arabic phrase: they are drawn with the Arabic font, which has
    // no glyphs for them (they print as empty boxes).
    receivedBy: "اسم وتوقيع ولي الأمر المستلم",
    paidBy: "اسم وتوقيع موظف المدرسة المسلّم",
    footer: "صدر عن Studafy بتاريخ {date}. يرجى الاحتفاظ بهذا الإيصال.",
  },
} as const;

// The minimal slice of fontkit this file uses. @pdf-lib/fontkit ships no usable types for layout.
interface GlyphPath {
  scale(x: number, y: number): GlyphPath;
  toSVG(): string;
}
export interface LayoutFont {
  unitsPerEm: number;
  layout(text: string): {
    glyphs: { path: GlyphPath }[];
    positions: { xAdvance: number; xOffset: number; yOffset: number }[];
  };
}
interface Fontkit {
  create(buffer: Buffer): LayoutFont;
}
const fontkit = ((fontkitModule as unknown as { default?: Fontkit }).default ??
  fontkitModule) as unknown as Fontkit;

let arabicFont: Promise<LayoutFont> | null = null;
/** Noto Sans Arabic, loaded once; shared with the payslip renderer (../payroll/payslip-render.ts). */
export function loadArabicFont(): Promise<LayoutFont> {
  arabicFont ??= Bun.file(notoSansArabic)
    .arrayBuffer()
    .then((bytes) => fontkit.create(Buffer.from(bytes)));
  return arabicFont;
}

/** Arabic letters, harakat and presentation forms. */
const ARABIC = /[\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufeff]/;
const NEUTRAL = /[\s\u060c\u061b\u061f.,:;!?()\-\u2013\u2014"'\u00ab\u00bb]/;

interface Run {
  text: string;
  arabic: boolean;
}

/**
 * Split a line into Arabic and non-Arabic runs, in logical order. Spaces and punctuation between
 * two Arabic letters stay inside the Arabic run, so a phrase is laid out (and joined) as one; at a
 * script boundary they go with the Latin side.
 */
function splitRuns(text: string): Run[] {
  const characters = [...text];
  const isArabicAt = (index: number): boolean => {
    const character = characters[index]!;
    if (ARABIC.test(character)) return true;
    if (!NEUTRAL.test(character)) return false;
    let before = index - 1;
    while (before >= 0 && NEUTRAL.test(characters[before]!)) before -= 1;
    let after = index + 1;
    while (after < characters.length && NEUTRAL.test(characters[after]!)) after += 1;
    return (
      before >= 0 &&
      after < characters.length &&
      ARABIC.test(characters[before]!) &&
      ARABIC.test(characters[after]!)
    );
  };

  const runs: Run[] = [];
  characters.forEach((character, index) => {
    const arabic = isArabicAt(index);
    const last = runs.at(-1);
    if (last && last.arabic === arabic) last.text += character;
    else runs.push({ text: character, arabic });
  });
  return runs;
}

/** Characters Helvetica's WinAnsi encoding cannot draw become "?", rather than failing the PDF. */
function latinSafe(value: string): string {
  return value.replace(
    /[^\u0020-\u007e\u00a0-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2026]/g,
    "?",
  );
}

export interface TextStyle {
  size: number;
  bold?: boolean;
  color?: RGB;
}

/** Draws mixed Arabic and Latin text; shared with the payslip renderer. */
export class TextPainter {
  constructor(
    private readonly page: PDFPage,
    private readonly latin: PDFFont,
    private readonly latinBold: PDFFont,
    private readonly arabic: LayoutFont,
    private readonly rtl: boolean,
  ) {}

  /**
   * Runs in drawing (left-to-right) order: an RTL line reads its runs right to left. In an RTL line
   * the spaces and punctuation at the edges of a Latin run belong to the right-to-left flow, so
   * they are mirrored to the run's other side: "فاتورة INV-1" keeps its space between the two
   * words, and a sentence's closing full stop lands at its (left) end.
   */
  private visualRuns(text: string): Run[] {
    const runs = splitRuns(text);
    // A line in one script reads as it is; only a mixed line has run edges to mirror.
    if (!this.rtl || runs.length < 2) return runs;
    return runs.reverse().map((run) => {
      if (run.arabic) return run;
      const match =
        /^([\s.,:;!?\u00b7\-\u2013\u2014]*)([\s\S]*?)([\s.,:;!?\u00b7\-\u2013\u2014]*)$/.exec(
          run.text,
        );
      if (!match) return run;
      const [, leading = "", core = "", trailing = ""] = match;
      const reverse = (value: string) => [...value].reverse().join("");
      return { text: reverse(trailing) + core + reverse(leading), arabic: false };
    });
  }

  private runWidth(run: Run, style: TextStyle): number {
    if (run.arabic) {
      const scale = style.size / this.arabic.unitsPerEm;
      return this.arabic
        .layout(run.text)
        .positions.reduce((sum, position) => sum + position.xAdvance * scale, 0);
    }
    const font = style.bold ? this.latinBold : this.latin;
    return font.widthOfTextAtSize(latinSafe(run.text), style.size);
  }

  width(text: string, style: TextStyle): number {
    return this.visualRuns(text).reduce((sum, run) => sum + this.runWidth(run, style), 0);
  }

  draw(text: string, x: number, y: number, style: TextStyle): void {
    const color = style.color ?? rgb(0.08, 0.12, 0.18);
    let penX = x;
    for (const run of this.visualRuns(text)) {
      if (!run.arabic) {
        const font = style.bold ? this.latinBold : this.latin;
        const value = latinSafe(run.text);
        this.page.drawText(value, { x: penX, y, size: style.size, font, color });
        penX += font.widthOfTextAtSize(value, style.size);
        continue;
      }
      // fontkit returns the run's glyphs already in visual order, with mark offsets.
      const scale = style.size / this.arabic.unitsPerEm;
      const { glyphs, positions } = this.arabic.layout(run.text);
      glyphs.forEach((glyph, index) => {
        const position = positions[index]!;
        // Font units are y-up; drawSvgPath reads SVG's y-down, so flip while scaling.
        const path = glyph.path.scale(scale, -scale).toSVG();
        if (path) {
          this.page.drawSvgPath(path, {
            x: penX + position.xOffset * scale,
            y: y + position.yOffset * scale,
            color,
          });
        }
        penX += position.xAdvance * scale;
      });
    }
  }
}

/** A label and its value, or a heading that starts a group of rows (an invoice's lines). */
type LayoutRow = [string, string] | { heading: string };

/** One receipt page: what every receipt shares, whatever it records. */
interface ReceiptLayout {
  locale: "en" | "ar";
  /** The English title, for the PDF's own metadata. */
  metadataTitle: string;
  schoolName: string;
  letterhead?: Letterhead | null | undefined;
  title: string;
  amountLabel: string;
  amount: string;
  documentNumber: string;
  rows: LayoutRow[];
  /** Lines to sign, each with its caption under it. */
  signatures: string[];
  footer: string;
  generatedAt: Date;
  /** A QR code (the e-invoice's) with its caption, drawn under the rows. */
  qr?: { value: string; caption: string } | null;
}

/** The largest the logo is drawn, in points; it keeps its proportions inside this square. */
export const LOGO_BOX = 60;

/**
 * The school's logo as a PDF image, or null when there is none or pdf-lib cannot read it: the
 * document then prints without it. Shared with the payslip renderer.
 */
export async function embedLogo(
  document: PDFDocument,
  logo: LetterheadLogo | null | undefined,
): Promise<PDFImage | null> {
  if (!logo) return null;
  try {
    return logo.format === "png"
      ? await document.embedPng(logo.bytes)
      : await document.embedJpg(logo.bytes);
  } catch {
    return null;
  }
}

/**
 * Draw the logo inside LOGO_BOX with its top at `top`, against `edge` (its left side in RTL, its
 * right side otherwise). Returns the y of its bottom.
 */
export function drawLogo(
  page: PDFPage,
  image: PDFImage,
  at: { top: number; edge: number; rtl: boolean },
): number {
  const scale = Math.min(LOGO_BOX / image.width, LOGO_BOX / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  page.drawImage(image, {
    x: at.rtl ? at.edge : at.edge - width,
    y: at.top - height,
    width,
    height,
  });
  return at.top - height;
}

async function renderLayout(layout: ReceiptLayout): Promise<Uint8Array> {
  const rtl = layout.locale === "ar";

  const document = await PDFDocument.create();
  document.setTitle(`${layout.metadataTitle} ${layout.documentNumber}`);
  document.setCreator("Studafy");
  document.setCreationDate(layout.generatedAt);

  const latin = await document.embedFont(StandardFonts.Helvetica);
  const latinBold = await document.embedFont(StandardFonts.HelveticaBold);
  const arabic = await loadArabicFont();
  let page = document.addPage([595, 842]);
  let painter = new TextPainter(page, latin, latinBold, arabic, rtl);
  const margin = 56;
  const right = page.getWidth() - margin;
  const muted = rgb(0.38, 0.43, 0.5);
  const accent = rgb(0.15, 0.39, 0.92);
  const rule = (y: number, from = margin, to = right) =>
    page.drawLine({
      start: { x: from, y },
      end: { x: to, y },
      thickness: 1,
      color: rgb(0.86, 0.88, 0.91),
    });

  /** Draw text at the reading-start edge (left in LTR, right in RTL), or `offset` in from it. */
  const line = (value: string, y: number, style: TextStyle & { offset?: number }) => {
    const offset = style.offset ?? 0;
    const x = rtl ? right - offset - painter.width(value, style) : margin + offset;
    painter.draw(value, x, y, style);
  };

  let y = page.getHeight() - margin - 10;
  const logo = await embedLogo(document, layout.letterhead?.logo);
  // The logo sits at the far edge (right in English, left in Arabic), top-aligned with the name.
  const logoBottom = logo
    ? drawLogo(page, logo, { top: y + 14, edge: rtl ? margin : right, rtl })
    : y;
  const [name = layout.schoolName, ...otherNames] = layout.letterhead?.names ?? [];
  line(name || layout.schoolName, y, { size: 18, bold: true });
  for (const other of otherNames) {
    y -= 18;
    line(other, y, { size: 12, bold: true });
  }
  if (layout.letterhead?.contact) {
    y -= 16;
    line(layout.letterhead.contact, y, { size: 9, color: muted });
  }
  y = Math.min(y - 28, logoBottom - 20);
  line(layout.title, y, { size: 13, bold: true, color: accent });
  y -= 14;
  rule(y);
  y -= 30;

  line(layout.amountLabel, y, { size: 10, color: muted });
  y -= 26;
  line(layout.amount, y, { size: 24, bold: true });
  y -= 36;

  // A long invoice runs onto another page rather than off the bottom of this one.
  const ensureRoom = (needed: number) => {
    if (y - needed >= margin) return;
    page = document.addPage([595, 842]);
    painter = new TextPainter(page, latin, latinBold, arabic, rtl);
    y = page.getHeight() - margin - 10;
  };

  for (const row of layout.rows) {
    if (!Array.isArray(row)) {
      ensureRoom(56);
      y -= 6;
      line(row.heading, y, { size: 11, bold: true, color: accent });
      y -= 6;
      rule(y);
      y -= 18;
      continue;
    }
    ensureRoom(24);
    const [label, value] = row;
    line(label, y, { size: 10, color: muted });
    line(value, y, { size: 11, offset: 170 });
    y -= 24;
  }
  ensureRoom(40 + layout.signatures.length * 58);

  if (layout.qr) {
    // The tax authority's QR, as it must appear on the printed invoice: dark modules as squares,
    // with the quiet zone uqr adds around them.
    const matrix = encodeQr(layout.qr.value, { ecc: "M", border: 2 }).data;
    const size = 120;
    const cell = size / matrix.length;
    y -= 6;
    line(layout.qr.caption, y, { size: 9, color: muted });
    y -= 8 + size;
    const left = rtl ? right - size : margin;
    matrix.forEach((row, r) =>
      row.forEach((dark, c) => {
        if (dark) {
          page.drawRectangle({
            x: left + c * cell,
            y: y + size - (r + 1) * cell,
            width: cell,
            height: cell,
            color: rgb(0, 0, 0),
          });
        }
      }),
    );
    y -= 10;
  }

  for (const caption of layout.signatures) {
    // A blank line to sign on, with what it is for under it.
    y -= 44;
    // Signed at the reading-start edge, like the text.
    if (rtl) rule(y, right - 300, right);
    else rule(y, margin, margin + 300);
    y -= 14;
    line(caption, y, { size: 9, color: muted });
  }

  y -= 12;
  rule(y);
  y -= 22;
  line(layout.footer.replace("{date}", layout.generatedAt.toISOString().slice(0, 10)), y, {
    size: 9,
    color: muted,
  });

  return document.save();
}

export async function renderReceiptPdf(input: ReceiptInput): Promise<Uint8Array> {
  const labels = LABELS[input.locale];
  const rows: [string, string][] = [
    ...(input.taxRegistrationNumber
      ? [[labels.taxRegistration, input.taxRegistrationNumber] as [string, string]]
      : []),
    [labels.receiptNumber, input.receiptNumber],
    [labels.date, input.paymentDate],
    [labels.student, input.studentName],
    [labels.admission, input.admissionNumber],
  ];
  if (input.familyName) rows.push([labels.family, input.familyName]);
  if (input.invoiceId) rows.push([labels.invoice, input.invoiceId]);
  if (input.paymentMode) rows.push([labels.method, labels.modes[input.paymentMode]]);
  const cheque = input.paymentMode === "cheque";
  if (input.referenceNo) {
    rows.push([cheque ? labels.chequeNumber : labels.reference, input.referenceNo]);
  }
  if (input.referenceDate) {
    rows.push([cheque ? labels.chequeDate : labels.referenceDate, input.referenceDate]);
  }
  if (input.draweeBank) rows.push([labels.draweeBank, input.draweeBank]);
  if (input.recordedBy) rows.push([labels.recordedBy, input.recordedBy]);
  rows.push([labels.status, labels.statuses[input.status]]);
  // Handed over at the counter before ERPNext confirmed the payment: say so on the receipt itself.
  const provisional = input.status === "pending";

  return renderLayout({
    locale: input.locale,
    metadataTitle: provisional ? LABELS.en.provisionalTitle : LABELS.en.title,
    schoolName: input.schoolName,
    letterhead: input.letterhead,
    title: provisional ? labels.provisionalTitle : labels.title,
    amountLabel: labels.amount,
    amount: `${input.amount} ${input.currency}`,
    documentNumber: input.receiptNumber,
    rows,
    signatures: [],
    footer: labels.footer,
    generatedAt: input.generatedAt,
    qr: input.einvoiceQr ? { value: input.einvoiceQr, caption: labels.einvoiceQr } : null,
  });
}

/** A refund handed back to a family, with lines for the guardian and the school to sign. */
export async function renderRefundReceiptPdf(input: RefundReceiptInput): Promise<Uint8Array> {
  const labels = LABELS[input.locale];
  const refund = REFUND_LABELS[input.locale];
  const rows: [string, string][] = [
    ...(input.taxRegistrationNumber
      ? [[labels.taxRegistration, input.taxRegistrationNumber] as [string, string]]
      : []),
    [labels.receiptNumber, input.receiptNumber],
    [refund.date, input.refundDate],
    [labels.student, input.studentName],
    [labels.admission, input.admissionNumber],
  ];
  if (input.familyName) rows.push([labels.family, input.familyName]);
  rows.push([labels.invoice, input.invoiceId]);
  rows.push([refund.method, labels.modes[input.payoutMode]]);
  rows.push([refund.reason, refund.reasons[input.reason]]);
  if (input.refundAmount !== input.paidOutAmount) {
    // Part of the refund was taken off what the invoice still owed; this much was handed back.
    rows.push([refund.refundTotal, `${input.refundAmount} ${input.currency}`]);
  }
  if (input.notes) rows.push([refund.notes, input.notes]);

  return renderLayout({
    locale: input.locale,
    metadataTitle: REFUND_LABELS.en.title,
    schoolName: input.schoolName,
    letterhead: input.letterhead,
    title: refund.title,
    amountLabel: refund.amount,
    amount: `${input.paidOutAmount} ${input.currency}`,
    documentNumber: input.receiptNumber,
    rows,
    signatures: [refund.receivedBy, refund.paidBy],
    footer: refund.footer,
    generatedAt: input.generatedAt,
  });
}

/** An invoice as the family reads it: what it bills, the discounts, the plan, what is owed. */
export interface InvoicePdfInput {
  locale: "en" | "ar";
  schoolName: string;
  letterhead?: Letterhead | null;
  taxRegistrationNumber: string | null;
  invoiceNumber: string;
  issuedDate: string;
  dueDate: string | null;
  periodTitle: string | null;
  studentName: string;
  admissionNumber: string;
  familyName: string | null;
  currency: string;
  lines: { name: string; amount: string }[];
  grossAmount: string;
  discountAmount: string | null;
  taxAmount: string | null;
  totalAmount: string;
  paidAmount: string;
  outstandingAmount: string;
  instalments: {
    dueDate: string;
    amount: string;
    status: "pending" | "partially_paid" | "paid" | "overdue";
  }[];
  status: "paid" | "partly_paid" | "overdue" | "upcoming" | "cancelled";
  generatedAt: Date;
}

const INVOICE_LABELS = {
  en: {
    title: "Invoice",
    amount: "Amount due",
    invoiceNumber: "Invoice number",
    issued: "Issue date",
    due: "Due date",
    period: "Billing period",
    lines: "Fees",
    gross: "Fees total",
    discount: "Discounts and scholarships",
    tax: "Tax",
    total: "Invoice total",
    paid: "Paid so far",
    outstanding: "Still owed",
    plan: "Payment plan",
    instalment: "Instalment due {date}",
    status: "Status",
    statuses: {
      paid: "Paid",
      partly_paid: "Partly paid",
      overdue: "Overdue",
      upcoming: "Not yet due",
      cancelled: "Cancelled",
    },
    instalmentStatuses: {
      pending: "Not yet due",
      partially_paid: "Partly paid",
      paid: "Paid",
      overdue: "Overdue",
    },
    footer: "Issued by Studafy on {date}.",
  },
  ar: {
    title: "فاتورة",
    amount: "المبلغ المستحق",
    invoiceNumber: "رقم الفاتورة",
    issued: "تاريخ الإصدار",
    due: "تاريخ الاستحقاق",
    period: "فترة الفوترة",
    lines: "الرسوم",
    gross: "مجموع الرسوم",
    discount: "الخصومات والمنح",
    tax: "الضريبة",
    total: "إجمالي الفاتورة",
    paid: "المدفوع حتى الآن",
    outstanding: "المتبقي",
    plan: "خطة الدفع",
    instalment: "قسط مستحق في {date}",
    status: "الحالة",
    statuses: {
      paid: "مدفوعة",
      partly_paid: "مدفوعة جزئيًا",
      overdue: "متأخرة",
      upcoming: "لم يحن موعدها",
      cancelled: "ملغاة",
    },
    instalmentStatuses: {
      pending: "لم يحن موعده",
      partially_paid: "مدفوع جزئيًا",
      paid: "مدفوع",
      overdue: "متأخر",
    },
    footer: "صدرت عن Studafy بتاريخ {date}.",
  },
} as const;

/** An invoice the family can keep or print: its fees line by line, discounts, plan and balance. */
export async function renderInvoicePdf(input: InvoicePdfInput): Promise<Uint8Array> {
  const labels = INVOICE_LABELS[input.locale];
  const money = (amount: string) => `${amount} ${input.currency}`;
  const rows: LayoutRow[] = [
    ...(input.taxRegistrationNumber
      ? [[LABELS[input.locale].taxRegistration, input.taxRegistrationNumber] as [string, string]]
      : []),
    [labels.invoiceNumber, input.invoiceNumber],
    [labels.issued, input.issuedDate],
  ];
  if (input.dueDate) rows.push([labels.due, input.dueDate]);
  if (input.periodTitle) rows.push([labels.period, input.periodTitle]);
  rows.push([LABELS[input.locale].student, input.studentName]);
  rows.push([LABELS[input.locale].admission, input.admissionNumber]);
  if (input.familyName) rows.push([LABELS[input.locale].family, input.familyName]);
  rows.push([labels.status, labels.statuses[input.status]]);

  rows.push({ heading: labels.lines });
  for (const line of input.lines) rows.push([line.name, money(line.amount)]);
  rows.push([labels.gross, money(input.grossAmount)]);
  if (input.discountAmount) rows.push([labels.discount, `- ${money(input.discountAmount)}`]);
  if (input.taxAmount) rows.push([labels.tax, money(input.taxAmount)]);
  rows.push([labels.total, money(input.totalAmount)]);
  rows.push([labels.paid, money(input.paidAmount)]);
  rows.push([labels.outstanding, money(input.outstandingAmount)]);

  if (input.instalments.length > 0) {
    rows.push({ heading: labels.plan });
    for (const instalment of input.instalments) {
      rows.push([
        labels.instalment.replace("{date}", instalment.dueDate),
        `${money(instalment.amount)} \u00b7 ${labels.instalmentStatuses[instalment.status]}`,
      ]);
    }
  }

  return renderLayout({
    locale: input.locale,
    metadataTitle: INVOICE_LABELS.en.title,
    schoolName: input.schoolName,
    letterhead: input.letterhead,
    title: labels.title,
    amountLabel: labels.amount,
    amount: money(input.outstandingAmount),
    documentNumber: input.invoiceNumber,
    rows,
    signatures: [],
    footer: labels.footer,
    generatedAt: input.generatedAt,
  });
}
