import { ApiError } from "@studafy/api-client";
import { Button, Card, Checkbox, Input, Select, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Loading } from "../../../components/Loading";
import { useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { FinancePageHeader } from "../shared";

import { useSavePayrollSettings } from "./mutations";
import { PayslipSettingsSection } from "./PayslipSettingsSection";
import {
  fetchPayrollLedger,
  fetchPayrollSettings,
  minorToInput,
  parseMajorToMinor,
  payrollKeys,
} from "./queries";

import "./payroll.css";

import type { PayrollSettings, PayrollSettingsBody, PayrollStatutoryRule } from "./queries";
import type { FormEvent } from "react";

type Preset = PayrollSettings["statutory_preset"];
type AppliesTo = PayrollStatutoryRule["applies_to"];

interface RuleDraft {
  name: string;
  nameAr: string;
  employeeRate: string;
  employerRate: string;
  housing: boolean;
  transport: boolean;
  other: boolean;
  cap: string;
  appliesTo: AppliesTo;
  countryCode: string;
}

const RATE = /^\d{1,3}(\.\d{1,4})?$/;
const PRESETS: readonly Preset[] = ["none", "jo_ssc", "sa_gosi", "custom"];

function ruleDraft(rule: PayrollStatutoryRule, minorUnit: number): RuleDraft {
  return {
    name: rule.name,
    nameAr: rule.name_ar ?? "",
    employeeRate: rule.employee_rate,
    employerRate: rule.employer_rate,
    housing: rule.base_includes_housing,
    transport: rule.base_includes_transport,
    other: rule.base_includes_other,
    cap: rule.cap_minor === null ? "" : minorToInput(rule.cap_minor, minorUnit),
    appliesTo: rule.applies_to,
    countryCode: rule.country_code ?? "",
  };
}

function ruleErrors(rule: RuleDraft, minorUnit: number) {
  const rate = (value: string) => !RATE.test(value.trim()) || Number(value) > 100;
  return {
    name: rule.name.trim() === "",
    employeeRate: rate(rule.employeeRate),
    employerRate: rate(rule.employerRate),
    cap: rule.cap.trim() !== "" && parseMajorToMinor(rule.cap, minorUnit) === null,
    countryCode:
      rule.appliesTo !== "all" && !/^[A-Z]{2}$/.test(rule.countryCode.trim().toUpperCase()),
  };
}

/**
 * Payroll settings (`/portal/finance/payroll/settings`), gated by `payroll:manage`: the payroll
 * currency, the social security scheme (a preset to start from, then editable rows) and the bank
 * account salaries are paid from. Nothing is deducted until the school saves a scheme: the default
 * is none. Income tax is entered per person; Studafy does not work out tax brackets. The payslip
 * section below (its own form and save) chooses when staff see payslips and what they show.
 */
export default function PayrollSettingsPage() {
  const { t } = useTranslation();
  const settings = useQuery({ queryKey: payrollKeys.settings, queryFn: fetchPayrollSettings });

  if (settings.isPending) return <Loading />;
  if (settings.isError || !settings.data) {
    return <p role="alert">{t("payroll.settings.loadError")}</p>;
  }
  return <SettingsForm key={settings.data.updated_at ?? "new"} settings={settings.data} />;
}

function SettingsForm({ settings }: { settings: PayrollSettings }) {
  const { t } = useTranslation();
  const { show } = useToast();
  const save = useSavePayrollSettings();
  const ledger = useQuery({ queryKey: payrollKeys.ledger, queryFn: fetchPayrollLedger });
  const [currency, setCurrency] = useState(settings.currency);
  const [preset, setPreset] = useState<Preset>(settings.statutory_preset);
  const [account, setAccount] = useState(settings.default_payment_account ?? "");
  const minorUnit = settings.currency_minor_unit;
  const [rules, setRules] = useState<RuleDraft[]>(() =>
    settings.rules.map((rule) => ruleDraft(rule, minorUnit)),
  );

  const currencyValid = /^[A-Z]{3}$/.test(currency.trim().toUpperCase());
  const errors = rules.map((rule) => ruleErrors(rule, minorUnit));
  const valid = currencyValid && errors.every((error) => !Object.values(error).some(Boolean));

  function choosePreset(next: Preset) {
    setPreset(next);
    if (next === "custom") return;
    const found = settings.presets.find((option) => option.key === next);
    setRules((found?.rules ?? []).map((rule) => ruleDraft(rule, minorUnit)));
  }

  function setRule(index: number, patch: Partial<RuleDraft>) {
    setRules((current) => current.map((rule, at) => (at === index ? { ...rule, ...patch } : rule)));
    setPreset("custom");
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    const body: PayrollSettingsBody = {
      currency: currency.trim().toUpperCase(),
      statutory_preset: preset,
      default_payment_account: account || null,
      rules: rules.map((rule) => ({
        name: rule.name.trim(),
        name_ar: rule.nameAr.trim() || null,
        employee_rate: rule.employeeRate.trim(),
        employer_rate: rule.employerRate.trim(),
        base_includes_housing: rule.housing,
        base_includes_transport: rule.transport,
        base_includes_other: rule.other,
        cap_minor: rule.cap.trim() === "" ? null : parseMajorToMinor(rule.cap, minorUnit),
        applies_to: rule.appliesTo,
        country_code: rule.appliesTo === "all" ? null : rule.countryCode.trim().toUpperCase(),
      })),
    };
    save.mutate(body, {
      onSuccess: () => show({ variant: "success", title: t("payroll.settings.savedToast") }),
      onError: (error) =>
        show({
          variant: "error",
          title: t("payroll.settings.saveError"),
          description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
        }),
    });
  }

  const presetOptions = PRESETS.map((key) => ({
    value: key,
    label: t(`payroll.presets.${key}`),
  }));
  const appliesOptions = (["all", "nationals", "non_nationals"] as const).map((value) => ({
    value,
    label: t(`payroll.settings.appliesTo.${value}`),
  }));
  const nationalityDependent = settings.presets.find(
    (option) => option.key === preset,
  )?.nationality_dependent;

  return (
    <div className="payroll">
      <FinancePageHeader
        helpTo={helpPath("payroll-setup")}
        title={t("payroll.settings.title")}
        description={t("payroll.settings.intro")}
        backTo="/portal/finance/payroll"
        links={[
          { label: t("payroll.nav.runs"), to: "/portal/finance/payroll" },
          { label: t("payroll.nav.staff"), to: "/portal/finance/payroll/staff" },
        ]}
      />

      <p className="payroll__warning" role="note">
        {t("payroll.settings.checkRates")}
      </p>

      <Card as="section" aria-label={t("payroll.settings.title")}>
        <Card.Body>
          <form className="payroll__form" onSubmit={handleSubmit}>
            <div className="payroll__grid">
              <Input
                label={t("payroll.settings.currency")}
                helperText={t("payroll.settings.currencyHelp")}
                maxLength={3}
                required
                value={currency}
                error={currencyValid ? undefined : t("payroll.settings.currencyInvalid")}
                onChange={(event) => setCurrency(event.target.value)}
              />
              <Select
                label={t("payroll.settings.preset")}
                value={preset}
                options={presetOptions}
                onChange={choosePreset}
              />
            </div>
            {nationalityDependent ? (
              <p className="payroll__note">{t("payroll.settings.nationalityDependent")}</p>
            ) : null}

            <fieldset className="payroll__fieldset">
              <legend>{t("payroll.settings.rules")}</legend>
              {rules.length === 0 ? (
                <p className="payroll__note">{t("payroll.settings.noRules")}</p>
              ) : null}
              {rules.map((rule, index) => {
                const error = errors[index];
                return (
                  <div className="payroll__row sf-field-row sf-field-row--grid" key={index}>
                    <Input
                      label={t("payroll.settings.ruleName")}
                      maxLength={80}
                      value={rule.name}
                      error={error?.name ? t("payroll.settings.required") : undefined}
                      onChange={(event) => setRule(index, { name: event.target.value })}
                    />
                    <Input
                      label={t("payroll.settings.ruleNameAr")}
                      helperText={t("payroll.settings.ruleNameArHelp")}
                      maxLength={80}
                      dir="rtl"
                      lang="ar"
                      value={rule.nameAr}
                      onChange={(event) => setRule(index, { nameAr: event.target.value })}
                    />
                    <Input
                      label={t("payroll.settings.employeeRate")}
                      inputMode="decimal"
                      suffix="%"
                      value={rule.employeeRate}
                      error={error?.employeeRate ? t("payroll.settings.rateInvalid") : undefined}
                      onChange={(event) => setRule(index, { employeeRate: event.target.value })}
                    />
                    <Input
                      label={t("payroll.settings.employerRate")}
                      inputMode="decimal"
                      suffix="%"
                      value={rule.employerRate}
                      error={error?.employerRate ? t("payroll.settings.rateInvalid") : undefined}
                      onChange={(event) => setRule(index, { employerRate: event.target.value })}
                    />
                    <Input
                      label={t("payroll.settings.cap", { currency })}
                      helperText={t("payroll.settings.capHelp")}
                      inputMode="decimal"
                      value={rule.cap}
                      error={error?.cap ? t("payroll.settings.amountInvalid") : undefined}
                      onChange={(event) => setRule(index, { cap: event.target.value })}
                    />
                    <Select
                      label={t("payroll.settings.appliesToLabel")}
                      value={rule.appliesTo}
                      options={appliesOptions}
                      onChange={(appliesTo) => setRule(index, { appliesTo })}
                    />
                    {rule.appliesTo !== "all" ? (
                      <Input
                        label={t("payroll.settings.country")}
                        maxLength={2}
                        value={rule.countryCode}
                        error={
                          error?.countryCode ? t("payroll.settings.countryInvalid") : undefined
                        }
                        onChange={(event) => setRule(index, { countryCode: event.target.value })}
                      />
                    ) : null}
                    <fieldset className="payroll__fieldset">
                      <legend>{t("payroll.settings.baseIncludes")}</legend>
                      <Checkbox
                        label={t("payroll.codes.housing")}
                        checked={rule.housing}
                        onChange={(event) => setRule(index, { housing: event.target.checked })}
                      />
                      <Checkbox
                        label={t("payroll.codes.transport")}
                        checked={rule.transport}
                        onChange={(event) => setRule(index, { transport: event.target.checked })}
                      />
                      <Checkbox
                        label={t("payroll.codes.other")}
                        checked={rule.other}
                        onChange={(event) => setRule(index, { other: event.target.checked })}
                      />
                    </fieldset>
                    <div className="sf-field-row__action">
                      <Button
                        type="button"
                        variant="tertiary"
                        onClick={() => {
                          setRules((current) => current.filter((_, at) => at !== index));
                          setPreset("custom");
                        }}
                      >
                        {t("payroll.settings.removeRule")}
                      </Button>
                    </div>
                  </div>
                );
              })}
              <div>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={rules.length >= 10}
                  onClick={() => {
                    setRules((current) => [
                      ...current,
                      {
                        name: "",
                        nameAr: "",
                        employeeRate: "0",
                        employerRate: "0",
                        housing: false,
                        transport: false,
                        other: false,
                        cap: "",
                        appliesTo: "all",
                        countryCode: "",
                      },
                    ]);
                    setPreset("custom");
                  }}
                >
                  {t("payroll.settings.addRule")}
                </Button>
              </div>
            </fieldset>

            <p className="payroll__note">{t("payroll.settings.incomeTaxNote")}</p>

            {ledger.data && ledger.data.payment_accounts.length > 0 ? (
              <Select
                label={t("payroll.settings.paymentAccount")}
                helperText={t("payroll.settings.paymentAccountHelp")}
                placeholder={t("payroll.settings.paymentAccountPlaceholder")}
                value={account || undefined}
                options={ledger.data.payment_accounts.map((option) => ({
                  value: option.name,
                  label: option.account_name,
                }))}
                onChange={setAccount}
              />
            ) : null}

            <div>
              <Button type="submit" loading={save.isPending} disabled={!valid}>
                {t("payroll.settings.save")}
              </Button>
            </div>
          </form>
        </Card.Body>
      </Card>

      <PayslipSettingsSection />

      <Card as="section" aria-label={t("payroll.settings.ledgerTitle")}>
        <Card.Body>
          <h2>{t("payroll.settings.ledgerTitle")}</h2>
          {ledger.isPending ? (
            <p role="status">{t("payroll.common.loading")}</p>
          ) : ledger.isError || !ledger.data ? (
            <p role="alert">{t("payroll.settings.ledgerError")}</p>
          ) : (
            <>
              <p className="payroll__note">
                {t("payroll.settings.ledgerIntro", { company: ledger.data.company })}
              </p>
              <ul className="payroll__items">
                {ledger.data.payroll_accounts.map((entry) => (
                  <li key={entry.key}>
                    <span>{entry.account_name}</span>
                    <span>
                      {entry.account
                        ? t("payroll.settings.accountFound")
                        : t("payroll.settings.accountMissing")}
                    </span>
                  </li>
                ))}
              </ul>
              {ledger.data.payroll_accounts.some((entry) => !entry.account) ? (
                <p className="payroll__warning" role="note">
                  {t("payroll.settings.accountsMissingHelp")}
                </p>
              ) : null}
            </>
          )}
        </Card.Body>
      </Card>
    </div>
  );
}
