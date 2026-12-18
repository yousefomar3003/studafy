import { ApiError } from "@studafy/api-client";
import { Button, Card, Checkbox, Input, Radio, RadioGroup, Select, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useTranslation } from "../../../lib/i18n";

import { useSavePayslipSettings } from "./mutations";
import { fetchPayslipSettings, payrollKeys } from "./queries";

import type { PayslipSettings, PayslipSettingsBody, PayslipVisibility } from "./queries";
import type { FormEvent } from "react";

type Language = PayslipSettingsBody["language"];

const VISIBILITY: readonly PayslipVisibility[] = ["paid", "approved", "hidden"];
const LANGUAGES: readonly Language[] = ["reader", "ar", "en", "bilingual"];
const NOTE_MAX = 300;

/**
 * The "Payslips" section of the payroll settings page (`payroll:manage`): when staff see their own
 * payslip, and what the printed payslip shows. The server enforces the visibility rule on
 * `/api/me/payslips`; finance prints every payslip whatever it says.
 */
export function PayslipSettingsSection() {
  const { t } = useTranslation();
  const settings = useQuery({
    queryKey: payrollKeys.payslipSettings,
    queryFn: fetchPayslipSettings,
  });

  return (
    <Card as="section" aria-label={t("payroll.payslipSettings.title")}>
      <Card.Body>
        <div className="payroll__form">
          <div>
            <h2>{t("payroll.payslipSettings.title")}</h2>
            <p className="payroll__note">{t("payroll.payslipSettings.intro")}</p>
          </div>
          {settings.isPending ? (
            <p role="status">{t("payroll.common.loading")}</p>
          ) : settings.isError || !settings.data ? (
            <p role="alert">{t("payroll.payslipSettings.loadError")}</p>
          ) : (
            <PayslipSettingsForm key={settings.data.updated_at ?? "new"} settings={settings.data} />
          )}
        </div>
      </Card.Body>
    </Card>
  );
}

function PayslipSettingsForm({ settings }: { settings: PayslipSettings }) {
  const { t } = useTranslation();
  const { show } = useToast();
  const save = useSavePayslipSettings();
  const [draft, setDraft] = useState<PayslipSettingsBody>({
    staff_visibility: settings.staff_visibility,
    show_employer_contributions: settings.show_employer_contributions,
    show_bank_details: settings.show_bank_details,
    show_year_to_date: settings.show_year_to_date,
    language: settings.language,
    footer_note: settings.footer_note ?? "",
  });
  const set = (patch: Partial<PayslipSettingsBody>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const note = draft.footer_note ?? "";

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    save.mutate(
      { ...draft, footer_note: note.trim() === "" ? null : note.trim() },
      {
        onSuccess: () =>
          show({ variant: "success", title: t("payroll.payslipSettings.savedToast") }),
        onError: (error) =>
          show({
            variant: "error",
            title: t("payroll.payslipSettings.saveError"),
            description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
          }),
      },
    );
  }

  return (
    <form className="payroll__form" onSubmit={handleSubmit}>
      <RadioGroup
        label={t("payroll.payslipSettings.visibility")}
        name="payslip-visibility"
        value={draft.staff_visibility}
        onChange={(value) => set({ staff_visibility: value as PayslipVisibility })}
      >
        {VISIBILITY.map((value) => (
          <Radio
            key={value}
            value={value}
            label={t(`payroll.payslipSettings.visibilityOptions.${value}`)}
          />
        ))}
      </RadioGroup>

      <fieldset className="payroll__fieldset">
        <legend>{t("payroll.payslipSettings.shows")}</legend>
        <Checkbox
          label={t("payroll.payslipSettings.showEmployer")}
          checked={draft.show_employer_contributions}
          onChange={(event) => set({ show_employer_contributions: event.target.checked })}
        />
        <Checkbox
          label={t("payroll.payslipSettings.showBank")}
          checked={draft.show_bank_details}
          onChange={(event) => set({ show_bank_details: event.target.checked })}
        />
        <Checkbox
          label={t("payroll.payslipSettings.showYearToDate")}
          checked={draft.show_year_to_date}
          onChange={(event) => set({ show_year_to_date: event.target.checked })}
        />
      </fieldset>

      <Select
        label={t("payroll.payslipSettings.language")}
        value={draft.language}
        options={LANGUAGES.map((value) => ({
          value,
          label: t(`payroll.payslipSettings.languageOptions.${value}`),
        }))}
        onChange={(language) => set({ language })}
      />

      <Input
        label={t("payroll.payslipSettings.footerNote")}
        helperText={t("payroll.payslipSettings.footerNoteHelp", { max: NOTE_MAX })}
        maxLength={NOTE_MAX}
        value={note}
        onChange={(event) => set({ footer_note: event.target.value })}
      />

      <div>
        <Button type="submit" loading={save.isPending}>
          {t("payroll.payslipSettings.save")}
        </Button>
      </div>
    </form>
  );
}
