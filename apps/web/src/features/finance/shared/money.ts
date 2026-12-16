import { directionFor, useLocale } from "../../../lib/i18n";

import type { Locale } from "../../../lib/i18n";

/**
 * The one way finance shows an amount of money, in both languages: grouped Western digits, the
 * currency's own decimals, and the ISO code after the number: "3,400.000 JOD". (A plain space, so
 * a narrow summary card can put the code on a second line rather than overflow.)
 *
 * In Arabic the amount is wrapped in a left-to-right isolate (U+2066 … U+2069). Without it an RTL
 * line lays the number and the code out as two runs and the reader sees "JOD 3,400.000" in one
 * place and "3,400.000 JOD" in another, depending on what surrounds the amount. Western digits are
 * deliberate: the finance pages mix amounts with invoice numbers and dates, and schools in the
 * region print statements and invoices with them.
 *
 * Amounts that arrive as decimal strings ("1800.750", the API's money fields) are grouped without
 * going through a float, so no amount is ever rounded for display.
 */

const LTR_ISOLATE = String.fromCharCode(0x2066);
const POP_ISOLATE = String.fromCharCode(0x2069);

// Linear: one optional sign, digits, and one optional fraction; nothing can backtrack.
// eslint-disable-next-line security/detect-unsafe-regex
const DECIMAL = /^(-)?(\d+)(?:\.(\d+))?$/;
const DEFAULT_DIGITS = 2;

/** The decimals a currency is written with (JOD 3, SAR 2, AED 2, EGP 2). */
export function currencyDigits(currency: string): number {
  try {
    return (
      new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
        .maximumFractionDigits ?? DEFAULT_DIGITS
    );
  } catch {
    // Not an ISO 4217 code: fall back rather than throw while rendering a page.
    return DEFAULT_DIGITS;
  }
}

function groupDigits(integer: bigint, locale: Locale): string {
  return new Intl.NumberFormat(locale, { numberingSystem: "latn", useGrouping: true }).format(
    integer,
  );
}

/** "1234.5" at 3 digits → "1,234.500"; never drops a digit the value carries. */
function formatDecimalString(value: string, digits: number, locale: Locale): string | null {
  const match = DECIMAL.exec(value.trim());
  if (!match) return null;
  const [, sign, integer = "0", fraction = ""] = match;
  const paddedFraction = fraction.padEnd(digits, "0");
  const grouped = groupDigits(BigInt(integer), locale);
  const negative = sign && /[1-9]/.test(integer + fraction) ? "-" : "";
  return `${negative}${grouped}${paddedFraction ? `.${paddedFraction}` : ""}`;
}

function formatNumberValue(value: number, digits: number, locale: Locale): string {
  return new Intl.NumberFormat(locale, {
    numberingSystem: "latn",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

/** The bare grouped figure, no currency: "1,800.750". For a column whose header names the currency. */
export function formatAmountNumber(
  amount: number | string,
  currency: string,
  locale: Locale,
  digits: number = currencyDigits(currency),
): string {
  if (typeof amount === "string") {
    return formatDecimalString(amount, digits, locale) ?? amount;
  }
  return formatNumberValue(amount, digits, locale);
}

function wrap(text: string, locale: Locale): string {
  return directionFor(locale) === "rtl" ? `${LTR_ISOLATE}${text}${POP_ISOLATE}` : text;
}

/**
 * "1,800.750 JOD". `amount` is a number in major units or a decimal string; `digits` defaults to
 * the currency's own decimals. A missing amount is "—".
 */
export function formatMoney(
  amount: number | string | null | undefined,
  currency: string,
  locale: Locale,
  digits?: number,
): string {
  if (amount === null || amount === undefined || amount === "") return "—";
  const figure = formatAmountNumber(amount, currency, locale, digits);
  return wrap(currency ? `${figure} ${currency}` : figure, locale);
}

/**
 * An amount with its direction shown: "+123.450 JOD" in, "−35.750 JOD" out (a bank statement line,
 * a petty cash movement). The sign sits inside the left-to-right isolate, so in Arabic it stays
 * attached to the number instead of jumping to the other end of the amount.
 */
export function formatSignedMoney(
  amount: number | string,
  sign: "+" | "−",
  currency: string,
  locale: Locale,
  digits?: number,
): string {
  const figure = formatAmountNumber(amount, currency, locale, digits);
  return wrap(`${sign}${figure}${currency ? ` ${currency}` : ""}`, locale);
}

/** Integer minor units ("fils") at the currency's exponent, without float arithmetic. */
export function formatMinorMoney(
  minor: number,
  unit: number,
  currency: string,
  locale: Locale,
): string {
  const negative = minor < 0;
  const digits = String(Math.abs(Math.round(minor))).padStart(unit + 1, "0");
  const decimal = unit > 0 ? `${digits.slice(0, -unit)}.${digits.slice(-unit)}` : digits;
  return formatMoney(`${negative ? "-" : ""}${decimal}`, currency, locale, unit);
}

export interface MoneyFormatters {
  /** A number in major units or an API decimal string: "1,800.750 JOD". */
  money: (amount: number | string | null | undefined, currency: string, digits?: number) => string;
  /** Integer minor units at `unit` decimals. */
  minorMoney: (minor: number, unit: number, currency: string) => string;
  /** The grouped figure alone ("1,800.750"), where the currency is already named nearby. */
  amount: (amount: number | string, currency: string, digits?: number) => string;
  /** An amount with its direction: "+123.450 JOD" or "−35.750 JOD". */
  signedMoney: (amount: number | string, sign: "+" | "−", currency: string) => string;
}

/** The finance money formatters bound to the reader's language. */
export function useMoney(): MoneyFormatters {
  const { locale } = useLocale();
  return {
    money: (amount, currency, digits) => formatMoney(amount, currency, locale, digits),
    minorMoney: (minor, unit, currency) => formatMinorMoney(minor, unit, currency, locale),
    amount: (amount, currency, digits) => formatAmountNumber(amount, currency, locale, digits),
    signedMoney: (amount, sign, currency) => formatSignedMoney(amount, sign, currency, locale),
  };
}
