import { Input } from "@studafy/ui";

import { useTranslation } from "../../../lib/i18n";

import type { PayrollStaffProfile } from "./queries";

export interface ProfileDraft {
  employeeNumber: string;
  nationality: string;
  bankName: string;
  iban: string;
  startDate: string;
  endDate: string;
}

export function profileDraftFrom(profile?: PayrollStaffProfile | null): ProfileDraft {
  return {
    employeeNumber: profile?.employee_number ?? "",
    nationality: profile?.nationality ?? "",
    bankName: profile?.bank_name ?? "",
    iban: profile?.iban ?? "",
    startDate: profile?.start_date ?? "",
    endDate: profile?.end_date ?? "",
  };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function profileErrors(draft: ProfileDraft) {
  const nationality = draft.nationality.trim().toUpperCase();
  return {
    employeeNumber: draft.employeeNumber.trim() === "",
    nationality: nationality !== "" && !/^[A-Z]{2}$/.test(nationality),
    startDate: !DATE.test(draft.startDate),
    endDate: draft.endDate !== "" && (!DATE.test(draft.endDate) || draft.endDate < draft.startDate),
  };
}

export function profileDraftValid(draft: ProfileDraft): boolean {
  return !Object.values(profileErrors(draft)).some(Boolean);
}

/** The profile fields of the API body; IBAN spaces are left for the API to strip and check. */
export function profileBodyFrom(draft: ProfileDraft) {
  return {
    employee_number: draft.employeeNumber.trim(),
    nationality: draft.nationality.trim().toUpperCase() || null,
    bank_name: draft.bankName.trim() || null,
    iban: draft.iban.trim() || null,
    start_date: draft.startDate,
    end_date: draft.endDate || null,
  };
}

/** Employee number, nationality (for nationality-dependent social security), bank and dates. */
export function ProfileFields({
  draft,
  onChange,
}: {
  draft: ProfileDraft;
  onChange: (draft: ProfileDraft) => void;
}) {
  const { t } = useTranslation();
  const errors = profileErrors(draft);
  const set = (patch: Partial<ProfileDraft>) => onChange({ ...draft, ...patch });
  return (
    <div className="payroll__grid">
      <Input
        label={t("payroll.profile.employeeNumber")}
        required
        maxLength={40}
        value={draft.employeeNumber}
        onChange={(event) => set({ employeeNumber: event.target.value })}
      />
      <Input
        label={t("payroll.profile.nationality")}
        helperText={t("payroll.profile.nationalityHelp")}
        maxLength={2}
        value={draft.nationality}
        error={errors.nationality ? t("payroll.profile.nationalityInvalid") : undefined}
        onChange={(event) => set({ nationality: event.target.value })}
      />
      <Input
        label={t("payroll.profile.bankName")}
        maxLength={140}
        value={draft.bankName}
        onChange={(event) => set({ bankName: event.target.value })}
      />
      <Input
        label={t("payroll.profile.iban")}
        helperText={t("payroll.profile.ibanHelp")}
        maxLength={50}
        dir="ltr"
        value={draft.iban}
        onChange={(event) => set({ iban: event.target.value })}
      />
      <Input
        label={t("payroll.profile.startDate")}
        type="date"
        required
        value={draft.startDate}
        onChange={(event) => set({ startDate: event.target.value })}
      />
      <Input
        label={t("payroll.profile.endDate")}
        helperText={t("payroll.profile.endDateHelp")}
        type="date"
        value={draft.endDate}
        error={errors.endDate ? t("payroll.profile.endDateInvalid") : undefined}
        onChange={(event) => set({ endDate: event.target.value })}
      />
    </div>
  );
}
