import { fromMinor, toMinor } from "../families/allocation";

/** "0.000" and friends. */
export function isZero(amount: string): boolean {
  return Number(amount) === 0;
}

/** A decimal string from the API in minor units (negative allowed), or 0 when it is not one. */
export function amountMinor(amount: string, minorUnit: number): number {
  const trimmed = amount.trim();
  const negative = trimmed.startsWith("-");
  const minor = toMinor(negative ? trimmed.slice(1) : trimmed, minorUnit) ?? 0;
  return negative ? -minor : minor;
}

/** The sum of decimal strings, back as a decimal string at the currency's precision. */
export function sumAmounts(amounts: readonly string[], minorUnit: number): string {
  return fromMinor(
    amounts.reduce((total, amount) => total + amountMinor(amount, minorUnit), 0),
    minorUnit,
  );
}

/** A statement line's or book entry's signed amount: money in positive, money out negative. */
export function signedMinor(
  row: { deposit: string; withdrawal: string },
  minorUnit: number,
): number {
  return amountMinor(row.deposit, minorUnit) - amountMinor(row.withdrawal, minorUnit);
}

/**
 * Typed amount text in minor units at `minorUnit` precision, or null when it is not a plain
 * non-negative decimal with at most that many places (`allowZero` false rejects 0).
 */
export function typedMinor(text: string, minorUnit: number, allowZero = false): number | null {
  const minor = toMinor(text, minorUnit);
  if (minor === null || (!allowZero && minor === 0)) return null;
  return minor;
}

/** Minor units as the number the API's amount fields take. */
export function minorToNumber(minor: number, minorUnit: number): number {
  return Number(fromMinor(minor, minorUnit));
}
