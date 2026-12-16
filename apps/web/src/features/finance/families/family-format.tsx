import { useMoney } from "../shared";

import "./guardian-contact.css";

import type { FamilyBalance, FamilyGuardian } from "./queries";
import type { MoneyFormatters } from "../shared";
import type { TFunction } from "i18next";

/** A phone as a `tel:` link target: digits and a leading +, nothing else. */
export function telHref(phone: string): string {
  const trimmed = phone.trim();
  return `tel:${trimmed.startsWith("+") ? "+" : ""}${trimmed.replace(/\D/g, "")}`;
}

/**
 * How to reach a guardian: their phone as a call link and their email when they have one (a parent
 * who signs in with a Studafy ID has none, so never a `mailto:null`). Phones and emails are always
 * laid out left to right, so "+962 79 123 4567" reads the same on an Arabic page.
 */
export function GuardianContact({
  guardian,
  showName = true,
}: {
  guardian: Pick<FamilyGuardian, "name" | "email" | "phone">;
  showName?: boolean;
}) {
  const phone = guardian.phone?.trim() || null;
  const email = guardian.email?.trim() || null;
  return (
    <span className="guardian-contact">
      {showName ? <span>{guardian.name}</span> : null}
      {phone ? (
        <a href={telHref(phone)} dir="ltr">
          {phone}
        </a>
      ) : null}
      {email ? (
        <a href={`mailto:${email}`} dir="ltr">
          {email}
        </a>
      ) : null}
    </span>
  );
}

/**
 * One line per currency. A family's money is never summed across currencies, so a household billed
 * in two shows two lines rather than one meaningless total.
 */
export function MoneyLines({
  balances,
  field,
}: {
  balances: readonly FamilyBalance[];
  field: "billed" | "outstanding" | "overdue" | "previous_years_outstanding";
}) {
  const { money } = useMoney();
  const lines = balances.filter((balance) => balance[`${field}_minor`] > 0);
  if (lines.length === 0) return <>—</>;
  return (
    <span className="families-money">
      {lines.map((balance) => (
        <span key={balance.currency}>{money(balance[field], balance.currency)}</span>
      ))}
    </span>
  );
}

/** The same lines as text, for places that take a string: "2,130.000 JOD + 50.00 AED", or "—". */
export function moneyText(
  balances: readonly FamilyBalance[],
  field: "billed" | "outstanding" | "overdue" | "previous_years_outstanding",
  money: MoneyFormatters["money"],
): string {
  const lines = balances.filter((balance) => balance[`${field}_minor`] > 0);
  if (lines.length === 0) return "—";
  return lines.map((balance) => money(balance[field], balance.currency)).join(" + ");
}

/** "Eldest", "2nd child", "3rd child", "Child 5". */
export function childPositionLabel(t: TFunction, position: number | null): string {
  if (position === null) return t("finance.families.position.notEnrolled");
  if (position === 1) return t("finance.families.position.eldest");
  if (position === 2) return t("finance.families.position.second");
  if (position === 3) return t("finance.families.position.third");
  return t("finance.families.position.nth", { position });
}
