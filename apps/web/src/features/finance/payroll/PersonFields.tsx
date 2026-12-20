import { Input } from "@studafy/ui";

import { useTranslation } from "../../../lib/i18n";

import type { PayrollStaffProfile } from "./queries";

/**
 * Who the person is: for someone with no Studafy account (a bus driver, cleaner, guard) their name
 * in English and/or Arabic and a contact email, since there is no account to take them from; for
 * anyone, their national ID, job title and phone.
 */
export interface PersonDraft {
  fullName: string;
  fullNameAr: string;
  nationalId: string;
  jobTitle: string;
  phone: string;
  contactEmail: string;
}

export function personDraftFrom(profile?: PayrollStaffProfile | null): PersonDraft {
  return {
    fullName: profile?.full_name ?? "",
    fullNameAr: profile?.full_name_ar ?? "",
    nationalId: profile?.national_id ?? "",
    jobTitle: profile?.job_title ?? "",
    phone: profile?.phone ?? "",
    contactEmail: profile && !profile.has_account ? (profile.email ?? "") : "",
  };
}

const PHONE = /^\+?[0-9][0-9 ()-]{5,29}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function personErrors(draft: PersonDraft, withAccount: boolean) {
  const phone = draft.phone.trim();
  const email = draft.contactEmail.trim();
  return {
    name: !withAccount && draft.fullName.trim() === "" && draft.fullNameAr.trim() === "",
    phone: phone !== "" && !PHONE.test(phone),
    contactEmail: !withAccount && email !== "" && !EMAIL.test(email),
  };
}

export function personDraftValid(draft: PersonDraft, withAccount: boolean): boolean {
  return !Object.values(personErrors(draft, withAccount)).some(Boolean);
}

/** The person fields of the API body; an account holder's name and email are their account's. */
export function personBodyFrom(draft: PersonDraft, withAccount: boolean) {
  const common = {
    national_id: draft.nationalId.trim() || null,
    job_title: draft.jobTitle.trim() || null,
    phone: draft.phone.trim() || null,
  };
  if (withAccount) return common;
  return {
    full_name: draft.fullName.trim() || null,
    full_name_ar: draft.fullNameAr.trim() || null,
    ...common,
    contact_email: draft.contactEmail.trim() || null,
  };
}

export function PersonFields({
  draft,
  onChange,
  withAccount,
}: {
  draft: PersonDraft;
  onChange: (draft: PersonDraft) => void;
  /** Someone with a Studafy account: their name and email come from it. */
  withAccount: boolean;
}) {
  const { t } = useTranslation();
  const errors = personErrors(draft, withAccount);
  const set = (patch: Partial<PersonDraft>) => onChange({ ...draft, ...patch });
  const nameError = errors.name ? t("payroll.person.nameRequired") : undefined;
  return (
    <div className="payroll__grid">
      {withAccount ? null : (
        <>
          <Input
            label={t("payroll.person.fullName")}
            maxLength={200}
            dir="ltr"
            value={draft.fullName}
            error={nameError}
            onChange={(event) => set({ fullName: event.target.value })}
          />
          <Input
            label={t("payroll.person.fullNameAr")}
            maxLength={200}
            dir="rtl"
            lang="ar"
            value={draft.fullNameAr}
            error={nameError}
            onChange={(event) => set({ fullNameAr: event.target.value })}
          />
        </>
      )}
      <Input
        label={t("payroll.person.jobTitle")}
        helperText={t("payroll.person.jobTitleHelp")}
        maxLength={120}
        value={draft.jobTitle}
        onChange={(event) => set({ jobTitle: event.target.value })}
      />
      <Input
        label={t("payroll.person.nationalId")}
        maxLength={40}
        dir="ltr"
        value={draft.nationalId}
        onChange={(event) => set({ nationalId: event.target.value })}
      />
      <Input
        label={t("payroll.person.phone")}
        type="tel"
        maxLength={30}
        dir="ltr"
        value={draft.phone}
        error={errors.phone ? t("payroll.person.phoneInvalid") : undefined}
        onChange={(event) => set({ phone: event.target.value })}
      />
      {withAccount ? null : (
        <Input
          label={t("payroll.person.contactEmail")}
          type="email"
          maxLength={254}
          dir="ltr"
          value={draft.contactEmail}
          error={errors.contactEmail ? t("payroll.person.contactEmailInvalid") : undefined}
          onChange={(event) => set({ contactEmail: event.target.value })}
        />
      )}
    </div>
  );
}
