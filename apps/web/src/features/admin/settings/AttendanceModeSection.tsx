import { ApiError } from "@studafy/api-client";
import { Checkbox, Radio, RadioGroup, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { useTranslation } from "../../../lib/i18n";
import { WEEKDAYS } from "../timetable/constants";

import { useUpdateAttendanceSettings } from "./mutations";
import { ATTENDANCE_SETTINGS_KEY, fetchAttendanceSettings } from "./queries";
import { SettingsCard } from "./SettingsCard";

import type { AttendanceMode } from "./queries";
import type { TFunction } from "i18next";
import type { FormEvent } from "react";

const MODES: readonly AttendanceMode[] = ["per_subject", "daily"];

/** Picker order, as in the timetable's school-week dialog: the week starting on Sunday. */
const PICKER_ORDER = [7, 1, 2, 3, 4, 5, 6];

/** "Sunday, Monday, …" in the school's own order. */
export function schoolDaysLabel(days: readonly number[], t: TFunction): string {
  return days
    .map((value) => WEEKDAYS.find((day) => day.value === value))
    .filter((day) => day !== undefined)
    .map((day) => t(day.labelKey))
    .join(", ");
}

/**
 * How attendance is taken (one register per subject, or once a day per section) and which weekdays
 * are school days (`GET/PUT /api/attendance/settings`, migration 000280). The school days are the
 * timetable's school week, so the timetable's school-week dialog edits the same list. A change
 * applies from the school's next day; the saved-but-not-yet-applied change is shown as pending.
 */
export function AttendanceModeSection() {
  const { t } = useTranslation();
  const { show } = useToast();
  const settings = useQuery({
    queryKey: ATTENDANCE_SETTINGS_KEY,
    queryFn: fetchAttendanceSettings,
  });
  const update = useUpdateAttendanceSettings();
  const [mode, setMode] = useState<AttendanceMode>("per_subject");
  const [days, setDays] = useState<number[]>([7, 1, 2, 3, 4]);
  const [daysError, setDaysError] = useState(false);
  const hydrated = useRef(false);

  useEffect(() => {
    if (!hydrated.current && settings.data) {
      // Edit what was saved last: the pending change when there is one, else what is in force.
      const latest = settings.data.pending ?? settings.data;
      setMode(latest.attendance_mode);
      setDays([...latest.school_days]);
      hydrated.current = true;
    }
  }, [settings.data]);

  function toggleDay(day: number, checked: boolean) {
    setDaysError(false);
    setDays((current) =>
      checked
        ? PICKER_ORDER.filter((candidate) => candidate === day || current.includes(candidate))
        : current.filter((candidate) => candidate !== day),
    );
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (days.length === 0) {
      setDaysError(true);
      return;
    }
    update.mutate(
      { attendance_mode: mode, school_days: days },
      {
        onSuccess: () =>
          show({ variant: "success", title: t("adminSchool.settings.attendanceMode.updated") }),
        onError: (error) =>
          show({
            variant: "error",
            title: t("adminSchool.settings.saveFailed"),
            description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
          }),
      },
    );
  }

  const loading = settings.isPending;
  const pending = settings.data?.pending ?? null;

  return (
    <SettingsCard
      title={t("adminSchool.settings.attendanceMode.title")}
      description={t("adminSchool.settings.attendanceMode.description")}
      onSubmit={handleSubmit}
      saving={update.isPending}
    >
      {settings.isError ? (
        <p role="alert">{t("adminSchool.settings.attendanceMode.loadError")}</p>
      ) : null}
      <RadioGroup
        label={t("adminSchool.settings.attendanceMode.modeLabel")}
        name="attendance-mode"
        value={mode}
        onChange={(value) => setMode(value as AttendanceMode)}
        disabled={loading}
      >
        {MODES.map((value) => (
          <div key={value}>
            <Radio value={value} label={t(`adminSchool.settings.attendanceMode.modes.${value}`)} />
            <p className="settings-card__description">
              {t(`adminSchool.settings.attendanceMode.modeHelp.${value}`)}
            </p>
          </div>
        ))}
      </RadioGroup>
      <fieldset className="settings-card__days">
        <legend>{t("adminSchool.settings.attendanceMode.daysLabel")}</legend>
        <p className="settings-card__description">
          {t("adminSchool.settings.attendanceMode.daysHelp")}
        </p>
        {PICKER_ORDER.map((value) => {
          const day = WEEKDAYS.find((candidate) => candidate.value === value)!;
          return (
            <Checkbox
              key={value}
              label={t(day.labelKey)}
              checked={days.includes(value)}
              disabled={loading}
              onChange={(event) => toggleDay(value, event.target.checked)}
            />
          );
        })}
        {daysError ? (
          <p role="alert" className="settings-card__error">
            {t("adminSchool.settings.attendanceMode.daysRequired")}
          </p>
        ) : null}
      </fieldset>
      <p className="settings-card__description">
        {t("adminSchool.settings.attendanceMode.fromTomorrow")}
      </p>
      {pending ? (
        <p className="settings-card__description" data-testid="attendance-mode-pending">
          {t("adminSchool.settings.attendanceMode.pending", {
            date: pending.effective_from,
            mode: t(`adminSchool.settings.attendanceMode.modes.${pending.attendance_mode}`),
            days: schoolDaysLabel(pending.school_days, t),
          })}
        </p>
      ) : null}
    </SettingsCard>
  );
}
