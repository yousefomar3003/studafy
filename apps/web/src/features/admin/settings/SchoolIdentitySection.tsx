import { ApiError } from "@studafy/api-client";
import { Button, Input, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";

import { useTranslation } from "../../../lib/i18n";

import { useRemoveSchoolLogo, useSetSchoolLogo, useUpdateSchoolIdentity } from "./mutations";
import { fetchSchoolIdentity, SCHOOL_IDENTITY_KEY } from "./queries";
import {
  fieldErrors,
  LOGO_CONTENT_TYPES,
  LOGO_MAX_BYTES,
  schoolIdentityFormSchema,
} from "./schema";
import { SettingsCard } from "./SettingsCard";

import type { UpdateSchoolIdentityBody } from "./mutations";
import type { SchoolIdentity } from "./queries";
import type { SchoolIdentityValues } from "./schema";
import type { ChangeEvent, FormEvent } from "react";

/** While a new logo waits for its malware scan, look again this often. */
const LOGO_CHECK_INTERVAL_MS = 5000;

const EMPTY_FORM: SchoolIdentityValues = { name: "", name_ar: "", address: "", phone: "" };

function formFrom(identity: SchoolIdentity): SchoolIdentityValues {
  return {
    name: identity.name,
    name_ar: identity.name_ar ?? "",
    address: identity.address ?? "",
    phone: identity.phone ?? "",
  };
}

/** Only the fields that changed; an emptied optional field is sent as null (cleared). */
function changedFields(
  saved: SchoolIdentity,
  values: SchoolIdentityValues,
): UpdateSchoolIdentityBody {
  const body: { -readonly [K in keyof UpdateSchoolIdentityBody]: UpdateSchoolIdentityBody[K] } = {};
  if (values.name !== saved.name) body.name = values.name;
  if (values.name_ar !== (saved.name_ar ?? "")) body.name_ar = values.name_ar || null;
  if (values.address !== (saved.address ?? "")) body.address = values.address || null;
  if (values.phone !== (saved.phone ?? "")) body.phone = values.phone || null;
  return body;
}

/**
 * The school's identity as printed on documents (`GET/PATCH /api/schools/current/identity`): its
 * name in English and Arabic, address, phone and logo. The registration email is shown but not
 * editable here (it is the verified contact; Studafy support changes it). The logo goes through the
 * storage gateway as `school.logo` and is shown only once its malware scan passes.
 */
export function SchoolIdentitySection() {
  const { t } = useTranslation();
  const { show } = useToast();
  const logoInputId = useId();
  const identity = useQuery({
    queryKey: SCHOOL_IDENTITY_KEY,
    queryFn: fetchSchoolIdentity,
    refetchInterval: (query) =>
      query.state.data?.logo?.status === "checking" ? LOGO_CHECK_INTERVAL_MS : false,
  });
  const update = useUpdateSchoolIdentity();
  const setLogo = useSetSchoolLogo();
  const removeLogo = useRemoveSchoolLogo();
  const [values, setValues] = useState<SchoolIdentityValues>(EMPTY_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [logoError, setLogoError] = useState<string | undefined>();
  const hydrated = useRef(false);

  useEffect(() => {
    if (!hydrated.current && identity.data) {
      setValues(formFrom(identity.data));
      hydrated.current = true;
    }
  }, [identity.data]);

  function showFailure(failure: unknown) {
    show({
      variant: "error",
      title: t("adminSchool.settings.saveFailed"),
      description: failure instanceof ApiError ? (failure.detail ?? failure.title) : undefined,
    });
  }

  function setField(field: keyof SchoolIdentityValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: "" }));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!identity.data) return;
    const result = schoolIdentityFormSchema.safeParse(values);
    if (!result.success) {
      setErrors(fieldErrors(result.error));
      return;
    }
    const body = changedFields(identity.data, result.data);
    const saved = () =>
      show({ variant: "success", title: t("adminSchool.settings.identity.updated") });
    if (Object.keys(body).length === 0) {
      saved();
      return;
    }
    update.mutate(body, {
      onSuccess: (next) => {
        setValues(formFrom(next));
        saved();
      },
      onError: showFailure,
    });
  }

  function handleLogoChosen(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!(LOGO_CONTENT_TYPES as readonly string[]).includes(file.type)) {
      setLogoError(t("adminSchool.settings.identity.logoWrongType"));
      return;
    }
    if (file.size > LOGO_MAX_BYTES) {
      setLogoError(t("adminSchool.settings.identity.logoTooLarge"));
      return;
    }
    setLogoError(undefined);
    setLogo.mutate(file, {
      onSuccess: () =>
        show({ variant: "success", title: t("adminSchool.settings.identity.logoUploaded") }),
      onError: showFailure,
    });
  }

  function handleRemoveLogo() {
    setLogoError(undefined);
    removeLogo.mutate(undefined, {
      onSuccess: () =>
        show({ variant: "success", title: t("adminSchool.settings.identity.logoRemoved") }),
      onError: showFailure,
    });
  }

  const loading = identity.isPending;
  const logo = identity.data?.logo ?? null;
  const logoBusy = setLogo.isPending || removeLogo.isPending;

  return (
    <SettingsCard
      title={t("adminSchool.settings.identity.title")}
      description={t("adminSchool.settings.identity.description")}
      onSubmit={handleSubmit}
      saving={update.isPending}
    >
      {identity.isError ? (
        <p className="settings-page__error" role="alert">
          {t("adminSchool.settings.identity.loadError")}
        </p>
      ) : null}
      <Input
        label={t("adminSchool.settings.identity.name")}
        value={values.name}
        onChange={(e) => setField("name", e.target.value)}
        error={errors.name ? t(errors.name) : undefined}
        maxLength={200}
        disabled={loading}
        required
      />
      <Input
        label={t("adminSchool.settings.identity.nameAr")}
        value={values.name_ar}
        onChange={(e) => setField("name_ar", e.target.value)}
        error={errors.name_ar ? t(errors.name_ar) : undefined}
        maxLength={200}
        dir="rtl"
        lang="ar"
        disabled={loading}
      />
      <Input
        label={t("adminSchool.settings.identity.address")}
        value={values.address}
        onChange={(e) => setField("address", e.target.value)}
        error={errors.address ? t(errors.address) : undefined}
        helperText={t("adminSchool.settings.identity.addressHelp")}
        maxLength={500}
        disabled={loading}
      />
      <Input
        label={t("adminSchool.settings.identity.phone")}
        type="tel"
        dir="ltr"
        value={values.phone}
        onChange={(e) => setField("phone", e.target.value)}
        error={errors.phone ? t(errors.phone) : undefined}
        helperText={t("adminSchool.settings.identity.phoneHelp")}
        maxLength={32}
        disabled={loading}
      />
      <Input
        label={t("adminSchool.settings.identity.email")}
        type="email"
        dir="ltr"
        value={identity.data?.email ?? ""}
        helperText={t("adminSchool.settings.identity.emailHelp")}
        readOnly
        disabled={loading}
      />

      <div className="school-identity__logo">
        <h3 className="school-identity__logo-title">{t("adminSchool.settings.identity.logo")}</h3>
        {logo?.status === "ready" && logo.url ? (
          <img
            className="school-identity__logo-preview"
            src={logo.url}
            alt={t("adminSchool.settings.identity.logoAlt")}
          />
        ) : null}
        {logo?.status === "checking" ? (
          <p className="settings-card__description" role="status">
            {t("adminSchool.settings.identity.logoChecking")}
          </p>
        ) : null}
        {logo?.status === "rejected" ? (
          <p className="settings-page__error" role="alert">
            {t("adminSchool.settings.identity.logoRejected")}
          </p>
        ) : null}
        {logo === null && !loading ? (
          <p className="settings-card__description">{t("adminSchool.settings.identity.noLogo")}</p>
        ) : null}
        <div className="school-identity__logo-actions">
          <label className="sf-field__label" htmlFor={logoInputId}>
            {logo
              ? t("adminSchool.settings.identity.replaceLogo")
              : t("adminSchool.settings.identity.uploadLogo")}
          </label>
          <input
            id={logoInputId}
            type="file"
            accept={LOGO_CONTENT_TYPES.join(",")}
            onChange={handleLogoChosen}
            disabled={loading || logoBusy}
          />
          {logo ? (
            <Button
              type="button"
              variant="secondary"
              onClick={handleRemoveLogo}
              loading={removeLogo.isPending}
              disabled={setLogo.isPending}
            >
              {t("adminSchool.settings.identity.removeLogo")}
            </Button>
          ) : null}
        </div>
        <p className="settings-card__description">
          {setLogo.isPending
            ? t("adminSchool.settings.identity.logoUploading")
            : t("adminSchool.settings.identity.logoHelp")}
        </p>
        {logoError ? (
          <p className="settings-page__error" role="alert">
            {logoError}
          </p>
        ) : null}
      </div>
    </SettingsCard>
  );
}
