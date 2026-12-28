import { Button, Input, Select } from "@studafy/ui";

import { useTranslation } from "../../../lib/i18n";

import { minorToInput, parseMajorToMinor } from "./queries";

import type { PayrollSalaryBody, PayrollSalaryVersion } from "./queries";

const ALLOWANCE_CODES = ["housing", "transport", "other"] as const;
type AllowanceCode = (typeof ALLOWANCE_CODES)[number];
type Mode = "amount" | "percent";

interface ComponentDraft {
  label: string;
  mode: Mode;
  value: string;
}

export interface SalaryDraft {
  effectiveFrom: string;
  basic: string;
  incomeTax: string;
  allowances: (ComponentDraft & { code: AllowanceCode })[];
  deductions: ComponentDraft[];
}

const PERCENT = /^\d{1,3}(\.\d{1,4})?$/;

function componentDraft(component: PayrollSalaryVersion["allowances"][number], minorUnit: number) {
  return component.percent !== null
    ? { label: component.label ?? "", mode: "percent" as const, value: component.percent }
    : {
        label: component.label ?? "",
        mode: "amount" as const,
        value: minorToInput(component.amount_minor ?? 0, minorUnit),
      };
}

/** A form's starting point: the salary in effect, or empty for a new profile. */
export function salaryDraftFrom(
  version: PayrollSalaryVersion | null | undefined,
  minorUnit: number,
  effectiveFrom = "",
): SalaryDraft {
  if (!version) {
    return { effectiveFrom, basic: "", incomeTax: "", allowances: [], deductions: [] };
  }
  return {
    effectiveFrom,
    basic: minorToInput(version.basic_minor, minorUnit),
    incomeTax:
      version.income_tax_minor > 0 ? minorToInput(version.income_tax_minor, minorUnit) : "",
    allowances: version.allowances.map((component) => ({
      ...componentDraft(component, minorUnit),
      code: (ALLOWANCE_CODES as readonly string[]).includes(component.code)
        ? (component.code as AllowanceCode)
        : "other",
    })),
    deductions: version.deductions.map((component) => componentDraft(component, minorUnit)),
  };
}

function componentValid(component: ComponentDraft, minorUnit: number): boolean {
  if (component.mode === "percent") {
    return PERCENT.test(component.value.trim()) && Number(component.value) <= 100;
  }
  const minor = parseMajorToMinor(component.value, minorUnit);
  return minor !== null && minor > 0;
}

/** Which fields are wrong, if any; the form shows each next to its field. */
export function salaryErrors(draft: SalaryDraft, minorUnit: number) {
  const basic = parseMajorToMinor(draft.basic, minorUnit);
  const tax = draft.incomeTax.trim() === "" ? 0 : parseMajorToMinor(draft.incomeTax, minorUnit);
  return {
    basic: basic === null,
    incomeTax: tax === null,
    allowances: draft.allowances.map((component) => !componentValid(component, minorUnit)),
    deductions: draft.deductions.map((component) => !componentValid(component, minorUnit)),
  };
}

export function salaryDraftValid(draft: SalaryDraft, minorUnit: number): boolean {
  const errors = salaryErrors(draft, minorUnit);
  return (
    !errors.basic &&
    !errors.incomeTax &&
    !errors.allowances.some(Boolean) &&
    !errors.deductions.some(Boolean)
  );
}

function componentBody(component: ComponentDraft, minorUnit: number) {
  return {
    label: component.label.trim() || null,
    amount_minor:
      component.mode === "amount" ? parseMajorToMinor(component.value, minorUnit) : null,
    // Left out, not null, when it is an amount (the generated body type has no null here).
    percent: component.mode === "percent" ? component.value.trim() : undefined,
  };
}

/** The API body for a valid draft (check `salaryDraftValid` first). */
export function salaryBodyFrom(draft: SalaryDraft, minorUnit: number): PayrollSalaryBody {
  return {
    effective_from: draft.effectiveFrom || undefined,
    basic_minor: parseMajorToMinor(draft.basic, minorUnit) ?? 0,
    income_tax_minor:
      draft.incomeTax.trim() === "" ? 0 : (parseMajorToMinor(draft.incomeTax, minorUnit) ?? 0),
    allowances: draft.allowances.map((component) => ({
      code: component.code,
      ...componentBody(component, minorUnit),
    })),
    deductions: draft.deductions.map((component) => componentBody(component, minorUnit)),
  };
}

interface SalaryFieldsProps {
  draft: SalaryDraft;
  onChange: (draft: SalaryDraft) => void;
  currency: string;
  minorUnit: number;
  /** Shows the "applies from" date (a salary change); a new profile's salary starts with it. */
  showEffectiveFrom?: boolean;
}

/** Basic salary, allowances (an amount or a percent of basic), recurring deductions, income tax. */
export function SalaryFields({
  draft,
  onChange,
  currency,
  minorUnit,
  showEffectiveFrom,
}: SalaryFieldsProps) {
  const { t } = useTranslation();
  const errors = salaryErrors(draft, minorUnit);
  const modeOptions = [
    { value: "amount" as const, label: t("payroll.salary.modeAmount", { currency }) },
    { value: "percent" as const, label: t("payroll.salary.modePercent") },
  ];

  const set = (patch: Partial<SalaryDraft>) => onChange({ ...draft, ...patch });

  return (
    <>
      {showEffectiveFrom ? (
        <Input
          label={t("payroll.salary.effectiveFrom")}
          helperText={t("payroll.salary.effectiveFromHelp")}
          type="date"
          required
          value={draft.effectiveFrom}
          onChange={(event) => set({ effectiveFrom: event.target.value })}
        />
      ) : null}
      <div className="payroll__grid">
        <Input
          label={t("payroll.salary.basic", { currency })}
          inputMode="decimal"
          required
          value={draft.basic}
          error={draft.basic !== "" && errors.basic ? t("payroll.salary.amountInvalid") : undefined}
          onChange={(event) => set({ basic: event.target.value })}
        />
        <Input
          label={t("payroll.salary.incomeTax", { currency })}
          helperText={t("payroll.salary.incomeTaxHelp")}
          inputMode="decimal"
          value={draft.incomeTax}
          error={errors.incomeTax ? t("payroll.salary.amountInvalid") : undefined}
          onChange={(event) => set({ incomeTax: event.target.value })}
        />
      </div>

      <fieldset className="payroll__fieldset">
        <legend>{t("payroll.salary.allowances")}</legend>
        {draft.allowances.map((component, index) => (
          <div className="payroll__row sf-field-row sf-field-row--grid" key={index}>
            <Select
              label={t("payroll.salary.allowanceType")}
              value={component.code}
              options={ALLOWANCE_CODES.map((code) => ({
                value: code,
                label: t(`payroll.codes.${code}`),
              }))}
              onChange={(code) =>
                set({
                  allowances: draft.allowances.map((item, at) =>
                    at === index ? { ...item, code } : item,
                  ),
                })
              }
            />
            <ComponentInputs
              component={component}
              modeOptions={modeOptions}
              invalid={Boolean(errors.allowances[index])}
              onChange={(patch) =>
                set({
                  allowances: draft.allowances.map((item, at) =>
                    at === index ? { ...item, ...patch } : item,
                  ),
                })
              }
              onRemove={() => set({ allowances: draft.allowances.filter((_, at) => at !== index) })}
            />
          </div>
        ))}
        <div>
          <Button
            type="button"
            variant="secondary"
            disabled={draft.allowances.length >= 10}
            onClick={() =>
              set({
                allowances: [
                  ...draft.allowances,
                  { code: "housing", label: "", mode: "amount", value: "" },
                ],
              })
            }
          >
            {t("payroll.salary.addAllowance")}
          </Button>
        </div>
      </fieldset>

      <fieldset className="payroll__fieldset">
        <legend>{t("payroll.salary.deductions")}</legend>
        <p className="payroll__note">{t("payroll.salary.deductionsHelp")}</p>
        {draft.deductions.map((component, index) => (
          <div className="payroll__row sf-field-row sf-field-row--grid" key={index}>
            <ComponentInputs
              component={component}
              modeOptions={modeOptions}
              invalid={Boolean(errors.deductions[index])}
              onChange={(patch) =>
                set({
                  deductions: draft.deductions.map((item, at) =>
                    at === index ? { ...item, ...patch } : item,
                  ),
                })
              }
              onRemove={() => set({ deductions: draft.deductions.filter((_, at) => at !== index) })}
            />
          </div>
        ))}
        <div>
          <Button
            type="button"
            variant="secondary"
            disabled={draft.deductions.length >= 10}
            onClick={() =>
              set({ deductions: [...draft.deductions, { label: "", mode: "amount", value: "" }] })
            }
          >
            {t("payroll.salary.addDeduction")}
          </Button>
        </div>
      </fieldset>
    </>
  );
}

function ComponentInputs({
  component,
  modeOptions,
  invalid,
  onChange,
  onRemove,
}: {
  component: ComponentDraft;
  modeOptions: { value: Mode; label: string }[];
  invalid: boolean;
  onChange: (patch: Partial<ComponentDraft>) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Input
        label={t("payroll.salary.label")}
        value={component.label}
        maxLength={80}
        onChange={(event) => onChange({ label: event.target.value })}
      />
      <Select
        label={t("payroll.salary.mode")}
        value={component.mode}
        options={modeOptions}
        onChange={(mode) => onChange({ mode })}
      />
      <Input
        label={
          component.mode === "percent" ? t("payroll.salary.percent") : t("payroll.salary.amount")
        }
        inputMode="decimal"
        value={component.value}
        error={invalid && component.value !== "" ? t("payroll.salary.valueInvalid") : undefined}
        onChange={(event) => onChange({ value: event.target.value })}
      />
      <div className="sf-field-row__action">
        <Button type="button" variant="tertiary" onClick={onRemove}>
          {t("payroll.salary.remove")}
        </Button>
      </div>
    </>
  );
}
