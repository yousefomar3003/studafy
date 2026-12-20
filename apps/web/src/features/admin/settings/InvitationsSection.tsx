import { ApiError } from "@studafy/api-client";
import { Input, useToast } from "@studafy/ui";
import { useEffect, useRef, useState } from "react";

import { useTranslation } from "../../../lib/i18n";

import { useUpdateSchoolSettings } from "./mutations";
import { fieldErrors, invitationsSchema } from "./schema";
import { SettingsCard } from "./SettingsCard";

import type { SchoolSettings } from "./queries";
import type { FormEvent } from "react";

export interface InvitationsSectionProps {
  settings: SchoolSettings | undefined;
  loading: boolean;
}

/**
 * How long an emailed invitation link stays valid (`invitation_expiry_days`, 1-365, default 7).
 * Applies to invitations sent or resent after the save; links already sent keep their date.
 */
export function InvitationsSection({ settings, loading }: InvitationsSectionProps) {
  const { t } = useTranslation();
  const { show } = useToast();
  const updateSettings = useUpdateSchoolSettings();
  const [days, setDays] = useState<number | "">(7);
  const [error, setError] = useState<string | undefined>();
  const hydrated = useRef(false);

  useEffect(() => {
    if (!hydrated.current && settings) {
      setDays(settings.invitation_expiry_days);
      hydrated.current = true;
    }
  }, [settings]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = invitationsSchema.safeParse({ invitation_expiry_days: days });
    if (!result.success) {
      setError(fieldErrors(result.error).invitation_expiry_days);
      return;
    }
    updateSettings.mutate(result.data, {
      onSuccess: () =>
        show({ variant: "success", title: t("adminSchool.settings.invitations.updated") }),
      onError: (failure) =>
        show({
          variant: "error",
          title: t("adminSchool.settings.saveFailed"),
          description: failure instanceof ApiError ? (failure.detail ?? failure.title) : undefined,
        }),
    });
  }

  return (
    <SettingsCard
      title={t("adminSchool.settings.invitations.title")}
      description={t("adminSchool.settings.invitations.description")}
      onSubmit={handleSubmit}
      saving={updateSettings.isPending}
    >
      <Input
        label={t("adminSchool.settings.invitations.expiryDays")}
        type="number"
        min={1}
        max={365}
        step={1}
        value={days}
        onChange={(e) => {
          setDays(e.target.value === "" ? "" : Number(e.target.value));
          setError(undefined);
        }}
        helperText={t("adminSchool.settings.invitations.expiryDaysHelp")}
        error={error ? t(error) : undefined}
        disabled={loading}
        required
      />
    </SettingsCard>
  );
}
