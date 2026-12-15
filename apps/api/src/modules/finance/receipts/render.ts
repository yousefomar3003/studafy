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

import type { PDFFont, PDFPage, RGB } from "pdf-lib";

export interface ReceiptInput {
  locale: "en" | "ar";
  schoolName: string;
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
interface LayoutFont {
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
function loadArabicFont(): Promise<LayoutFont> {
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

interface TextStyle {
  size: number;
  bold?: boolean;
  color?: RGB;
}

class TextPainter {
  constructor(
    private readonly page: PDFPage,
    private readonly latin: PDFFont,
    private readonly latinBold: PDFFont,
    private readonly arabic: LayoutFont,
    private readonly rtl: boolean,
  ) {}

  /** Runs in drawing (left-to-right) order: an RTL line reads its runs right to left. */
  private visualRuns(text: string): Run[] {
    const runs = splitRuns(text);
    return this.rtl ? runs.reverse() : runs;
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

/** One receipt page: what every receipt shares, whatever it records. */
interface ReceiptLayout {
  locale: "en" | "ar";
  /** The English title, for the PDF's own metadata. */
  metadataTitle: string;
  schoolName: string;
  title: string;
  amountLabel: string;
  amount: string;
  documentNumber: string;
  rows: [string, string][];
  /** Lines to sign, each with its caption under it. */
  signatures: string[];
  footer: string;
  generatedAt: Date;
  /** A QR code (the e-invoice's) with its caption, drawn under the rows. */
  qr?: { value: string; caption: string } | null;
}

async function renderLayout(layout: ReceiptLayout): Promise<Uint8Array> {
  const rtl = layout.locale === "ar";

  const document = await PDFDocument.create();
  document.setTitle(`${layout.metadataTitle} ${layout.documentNumber}`);
  document.setCreator("Studafy");
  document.setCreationDate(layout.generatedAt);

  const page = document.addPage([595, 842]);
  const painter = new TextPainter(
    page,
    await document.embedFont(StandardFonts.Helvetica),
    await document.embedFont(StandardFonts.HelveticaBold),
    await loadArabicFont(),
    rtl,
  );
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
  line(layout.schoolName, y, { size: 18, bold: true });
  y -= 28;
  line(layout.title, y, { size: 13, bold: true, color: accent });
  y -= 14;
  rule(y);
  y -= 30;

  line(layout.amountLabel, y, { size: 10, color: muted });
  y -= 26;
  line(layout.amount, y, { size: 24, bold: true });
  y -= 36;

  for (const [label, value] of layout.rows) {
    line(label, y, { size: 10, color: muted });
    line(value, y, { size: 11, offset: 170 });
    y -= 24;
  }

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
