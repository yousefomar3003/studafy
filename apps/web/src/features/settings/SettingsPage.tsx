import { ApiError } from "@studafy/api-client";
import { PLATFORM_ROLES } from "@studafy/constants";
import { Input, Radio, RadioGroup, Select, useToast } from "@studafy/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { ROLE_PRIORITY, useAccountProfileQuery } from "../../components/home/HomeHeader";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { LOCALE_LABELS, useLocale, useTranslation } from "../../lib/i18n";
import { THEME_PREFERENCES, useThemePreference } from "../../lib/theme";
import { SettingsCard } from "../admin/settings/SettingsCard";
import { holdsStaffRole } from "../records/queries";

import type { Locale } from "../../lib/i18n";
import type { ThemePreference } from "../../lib/theme";
import type { SelectOption } from "@studafy/ui";
import type { FormEvent } from "react";

// The school settings page's layout and card styles, so both settings pages look the same.
import "../admin/settings/settings.css";
import "./settings.css";

const DISPLAY_NAME_MAX = 200;

/**
 * Your name, email and role, laid out like the Profile section of the school settings page. School
 * and Studafy staff rename themselves through `PATCH /api/account/profile`; a student's or parent's
 * name comes from the school's records, so for them it is read-only.
 */
function ProfileSection() {
  const { t } = useTranslation();
  const { show } = useToast();
  const { roles } = useAuth();
  const canEdit =
    holdsStaffRole(roles) ||
    roles.some((role) => (PLATFORM_ROLES as readonly string[]).includes(role));
  const queryClient = useQueryClient();
  const { data: profile, isPending } = useAccountProfileQuery();
  const updateProfile = useMutation({
    mutationFn: async (display_name: string) => {
      const { data } = await api.PATCH("/api/account/profile", { body: { display_name } });
      return data;
    },
  });

  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string>();
  // Fill the field once from the server, then leave it alone so a background refetch cannot
  // overwrite what the person is typing.
  const hydrated = useRef(false);
  useEffect(() => {
    if (!hydrated.current && profile) {
      setDisplayName(profile.display_name ?? "");
      hydrated.current = true;
    }
  }, [profile]);

  const primaryRole = ROLE_PRIORITY.find((role) => roles.includes(role));

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = displayName.trim();
    if (!name) return setError(t("settings.profile.nameRequired"));
    if (name.length > DISPLAY_NAME_MAX) return setError(t("settings.profile.nameTooLong"));

    updateProfile.mutate(name, {
      onSuccess: (updated) => {
        setDisplayName(updated?.display_name ?? name);
        if (updated) queryClient.setQueryData(["account-profile"], updated);
        // Lists that show this person's name (users, members, staff accounts, teachers) read it fresh.
        void queryClient.invalidateQueries({ queryKey: ["users"] });
        void queryClient.invalidateQueries({ queryKey: ["invitations"] });
        void queryClient.invalidateQueries({ queryKey: ["admin", "teachers"] });
        show({ variant: "success", title: t("settings.profile.updated") });
      },
      onError: (failure) =>
        show({
          variant: "error",
          title: t("settings.saveFailed"),
          description: failure instanceof ApiError ? (failure.detail ?? failure.title) : undefined,
        }),
    });
  }

  return (
    <SettingsCard
      title={t("settings.profile.title")}
      description={t("settings.profile.description")}
      onSubmit={canEdit ? handleSubmit : undefined}
      saving={updateProfile.isPending}
      saveLabel={t("settings.saveChanges")}
    >
      <Input
        label={t("settings.profile.name")}
        value={displayName}
        onChange={(event) => {
          setDisplayName(event.target.value);
          setError(undefined);
        }}
        helperText={t(canEdit ? "settings.profile.nameHelp" : "settings.profile.nameReadOnly")}
        error={error}
        disabled={!canEdit || isPending}
        required={canEdit}
      />
      <Input
        label={t("settings.profile.email")}
        value={profile?.email ?? ""}
        helperText={t("settings.profile.emailHelp")}
        disabled
      />
      <Input
        label={t("settings.profile.role")}
        value={primaryRole ? t(`home.roles.${primaryRole}`) : ""}
        helperText={t("settings.profile.roleHelp")}
        disabled
      />
      <Input label={t("settings.profile.school")} value={profile?.school.name ?? ""} disabled />
    </SettingsCard>
  );
}

/** Display language for this browser: the same choice as the language button in the top bar. */
function LanguageSection() {
  const { t } = useTranslation();
  const { show } = useToast();
  const { locale, setLocale, supportedLocales } = useLocale();
  const [value, setValue] = useState<Locale>(locale);
  // The top bar's language button can change it too; follow it.
  useEffect(() => setValue(locale), [locale]);

  const options: SelectOption<Locale>[] = supportedLocales.map((code) => ({
    value: code,
    // eslint-disable-next-line security/detect-object-injection -- `code` iterates `supportedLocales`, a closed union of `LOCALE_LABELS`' own keys
    label: LOCALE_LABELS[code],
  }));

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocale(value);
    show({ variant: "success", title: t("settings.language.updated") });
  }

  return (
    <SettingsCard
      title={t("settings.language.title")}
      description={t("settings.language.description")}
      onSubmit={handleSubmit}
      saveLabel={t("settings.saveChanges")}
    >
      <Select
        label={t("settings.language.label")}
        options={options}
        value={value}
        onChange={setValue}
        helperText={t("settings.language.help")}
        required
      />
    </SettingsCard>
  );
}

/** Light, dark, or follow the device; kept in this browser (see `lib/theme`). */
function AppearanceSection() {
  const { t } = useTranslation();
  const { show } = useToast();
  const [theme, setTheme] = useThemePreference();
  const [value, setValue] = useState<ThemePreference>(theme);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTheme(value);
    show({ variant: "success", title: t("settings.appearance.updated") });
  }

  return (
    <SettingsCard
      title={t("settings.appearance.title")}
      description={t("settings.appearance.description")}
      onSubmit={handleSubmit}
      saveLabel={t("settings.saveChanges")}
    >
      <RadioGroup
        label={t("settings.appearance.label")}
        name="settings-theme"
        value={value}
        onChange={(next) => setValue(next as ThemePreference)}
      >
        {THEME_PREFERENCES.map((option) => (
          <Radio key={option} value={option} label={t(`settings.appearance.${option}`)} />
        ))}
      </RadioGroup>
    </SettingsCard>
  );
}

/**
 * Settings (`/portal/settings`): every person's own preferences, whatever their role. It is built
 * from the school settings page's parts — the same `SettingsCard` sections, grid and save-per-section
 * — so the two settings pages look and behave alike. Notifications, devices and the account are
 * links to the pages and panel that already own them.
 */
export default function SettingsPage() {
  const { t } = useTranslation();
  const { roles } = useAuth();
  const isStaff = holdsStaffRole(roles);

  return (
    <>
      <h1>{t("settings.title")}</h1>
      <p>{t("settings.intro")}</p>

      <div className="settings-page__grid">
        <ProfileSection />
        <LanguageSection />
        <AppearanceSection />

        <SettingsCard
          title={t("settings.notifications.title")}
          description={t("settings.notifications.description")}
        >
          <Link to="/portal/notifications/preferences">{t("settings.notifications.manage")}</Link>
        </SettingsCard>

        <SettingsCard
          title={t("settings.security.title")}
          description={t("settings.security.description")}
        >
          {/* A link to the sessions page rather than the profile menu's panel: importing that panel
              here too made the bundler split shared UI code out of every page's first load, which
              took the public home over its Lighthouse LCP budget. */}
          <Link to="/account/sessions">{t("userMenu.devicesAndSessions")}</Link>
        </SettingsCard>

        <SettingsCard
          title={t("settings.account.title")}
          description={t("settings.account.description")}
        >
          <ul className="my-settings__links">
            <li>
              <Link to="/account">{t("settings.account.open")}</Link>
            </li>
            {isStaff ? (
              <li>
                <Link to="/account/staff-record">{t("settings.account.staffRecord")}</Link>
              </li>
            ) : null}
            {isStaff ? (
              <li>
                <Link to="/account/payslips">{t("settings.account.payslips")}</Link>
              </li>
            ) : null}
            <li>
              <Link className="my-settings__danger" to="/account/delete">
                {t("settings.account.delete")}
              </Link>
            </li>
          </ul>
        </SettingsCard>
      </div>
    </>
  );
}
