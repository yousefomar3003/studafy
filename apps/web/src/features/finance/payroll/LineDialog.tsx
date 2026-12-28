import { ApiError } from "@studafy/api-client";
import { Button, Input, Modal, Select, useToast } from "@studafy/ui";
import { useState } from "react";

import { localizedName, useLocale, useTranslation } from "../../../lib/i18n";

import { useMoney } from "./labels";
import { useUpdatePayrollLine } from "./mutations";
import { minorToInput, parseMajorToMinor, payItemLabel } from "./queries";

import type { PayrollAdjustment, PayrollLine, PayrollPayItem, PayrollRunDetail } from "./queries";
import type { FormEvent } from "react";

const ADJUSTMENT_KINDS = [
  "bonus",
  "overtime",
  "other_addition",
  "absence",
  "advance_recovery",
  "other_deduction",
] as const satisfies readonly PayrollAdjustment["kind"][];

interface DraftAdjustment {
  kind: PayrollAdjustment["kind"];
  label: string;
  amount: string;
}

interface LineDialogProps {
  run: PayrollRunDetail;
  line: PayrollLine;
  onClose: () => void;
}

/**
 * One person's month: what they earn and what is taken off, and — while the run is a draft — the
 * days paid and the one-off additions and deductions (a bonus, an absence) for this month only.
 */
export function LineDialog({ run, line, onClose }: LineDialogProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { show } = useToast();
  const money = useMoney();
  const update = useUpdatePayrollLine(run.id);
  const editable = run.status === "draft";
  const minorUnit = run.currency_minor_unit;
  const format = (minor: number) => money(minor, run.currency, minorUnit);

  const [days, setDays] = useState(line.days_paid_overridden ? String(line.days_paid) : "");
  const [adjustments, setAdjustments] = useState<DraftAdjustment[]>(() =>
    line.adjustments.map((adjustment) => ({
      kind: adjustment.kind,
      label: adjustment.label ?? "",
      amount: minorToInput(adjustment.amount_minor, minorUnit),
    })),
  );

  const daysValue = days.trim() === "" ? null : Number(days);
  const daysValid =
    daysValue === null ||
    (Number.isInteger(daysValue) && daysValue >= 0 && daysValue <= line.days_in_period);
  const parsed = adjustments.map((adjustment) => parseMajorToMinor(adjustment.amount, minorUnit));
  const amountsValid = parsed.every((amount) => amount !== null && amount > 0);

  function setAdjustment(index: number, patch: Partial<DraftAdjustment>) {
    setAdjustments((current) =>
      current.map((adjustment, at) => (at === index ? { ...adjustment, ...patch } : adjustment)),
    );
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!daysValid || !amountsValid) return;
    update.mutate(
      {
        lineId: line.id,
        days_paid: daysValue,
        adjustments: adjustments.map((adjustment, index) => ({
          kind: adjustment.kind,
          label: adjustment.label.trim() || null,
          amount_minor: parsed[index] as number,
        })),
      },
      {
        onSuccess: () => {
          show({ variant: "success", title: t("payroll.line.savedToast") });
          onClose();
        },
        onError: (error) =>
          show({
            variant: "error",
            title: t("payroll.line.saveError"),
            description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
          }),
      },
    );
  }

  const items = (list: readonly PayrollPayItem[]) =>
    list.length === 0 ? (
      <p className="payroll__note">{t("payroll.line.none")}</p>
    ) : (
      <ul className="payroll__items">
        {list.map((item, index) => (
          <li key={`${item.code}-${index}`}>
            <span>{payItemLabel(item, t, locale)}</span>
            <span className="payroll__amount">{format(item.amount_minor)}</span>
          </li>
        ))}
      </ul>
    );

  return (
    <Modal
      open
      onClose={onClose}
      size="wide"
      title={localizedName(locale, line.staff_name, line.staff_name_ar)}
    >
      <form onSubmit={handleSubmit}>
        <Modal.Body>
          <div className="payroll__form">
            <dl className="payroll__summary">
              <div>
                <dt>{t("payroll.columns.employeeNumber")}</dt>
                <dd>{line.employee_number}</dd>
              </div>
              <div>
                <dt>{t("payroll.columns.daysPaid")}</dt>
                <dd>
                  {t("payroll.line.daysOf", { days: line.days_paid, of: line.days_in_period })}
                </dd>
              </div>
              <div>
                <dt>{t("payroll.columns.net")}</dt>
                <dd>{format(line.net_minor)}</dd>
              </div>
            </dl>

            <section className="payroll__grid" aria-label={t("payroll.line.breakdown")}>
              <div>
                <h3>{t("payroll.line.earnings")}</h3>
                {items(line.earnings)}
              </div>
              <div>
                <h3>{t("payroll.line.deductions")}</h3>
                {items(line.deductions)}
              </div>
              <div>
                <h3>{t("payroll.line.employer")}</h3>
                {items(line.employer_contributions)}
              </div>
            </section>

            {editable ? (
              <>
                <Input
                  label={t("payroll.line.daysPaid")}
                  helperText={t("payroll.line.daysPaidHelp", { days: line.days_in_period })}
                  inputMode="numeric"
                  value={days}
                  error={daysValid ? undefined : t("payroll.line.daysInvalid")}
                  onChange={(event) => setDays(event.target.value)}
                />

                <fieldset className="payroll__fieldset">
                  <legend>{t("payroll.line.adjustments")}</legend>
                  <p className="payroll__note">{t("payroll.line.adjustmentsHelp")}</p>
                  {adjustments.map((adjustment, index) => (
                    <div className="payroll__row sf-field-row sf-field-row--grid" key={index}>
                      <Select
                        label={t("payroll.line.kind")}
                        value={adjustment.kind}
                        options={ADJUSTMENT_KINDS.map((kind) => ({
                          value: kind,
                          label: t(`payroll.codes.${kind}`),
                        }))}
                        onChange={(kind) => setAdjustment(index, { kind })}
                      />
                      <Input
                        label={t("payroll.line.label")}
                        value={adjustment.label}
                        maxLength={80}
                        onChange={(event) => setAdjustment(index, { label: event.target.value })}
                      />
                      <Input
                        label={t("payroll.line.amount", { currency: run.currency })}
                        inputMode="decimal"
                        value={adjustment.amount}
                        error={
                          parsed[index] !== null && (parsed[index] ?? 0) > 0
                            ? undefined
                            : t("payroll.line.amountInvalid")
                        }
                        onChange={(event) => setAdjustment(index, { amount: event.target.value })}
                      />
                      <div className="sf-field-row__action">
                        <Button
                          type="button"
                          variant="tertiary"
                          onClick={() =>
                            setAdjustments((current) => current.filter((_, at) => at !== index))
                          }
                        >
                          {t("payroll.line.remove")}
                        </Button>
                      </div>
                    </div>
                  ))}
                  <div>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={adjustments.length >= 20}
                      onClick={() =>
                        setAdjustments((current) => [
                          ...current,
                          { kind: "bonus", label: "", amount: "" },
                        ])
                      }
                    >
                      {t("payroll.line.add")}
                    </Button>
                  </div>
                </fieldset>
              </>
            ) : null}
          </div>
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" variant="secondary" onClick={onClose}>
            {editable ? t("payroll.common.cancel") : t("payroll.common.close")}
          </Button>
          {editable ? (
            <Button type="submit" loading={update.isPending} disabled={!daysValid || !amountsValid}>
              {t("payroll.line.save")}
            </Button>
          ) : null}
        </Modal.Footer>
      </form>
    </Modal>
  );
}
