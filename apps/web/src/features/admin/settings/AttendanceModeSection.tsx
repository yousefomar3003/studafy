import { ApiError } from "@studafy/api-client";
import { Checkbox, Radio, RadioGroup, Select, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { useLocalizedName, useTranslation } from "../../../lib/i18n";
import { WEEKDAYS } from "../timetable/constants";
import { GRADE_LEVELS_KEY, fetchGradeLevels } from "../timetable/queries";

import { useUpdateAttendanceSettings } from "./mutations";
import { ATTENDANCE_SETTINGS_KEY, fetchAttendanceSettings } from "./queries";
import { SettingsCard } from "./SettingsCard";

import type { AttendanceMode } from "./queries";
import type { SelectOption } from "@studafy/ui";
import type { TFunction } from "i18next";
import type { FormEvent } from "react";

const MODES: readonly AttendanceMode[] = ["per_subject", "daily"];

/** A grade's select value when it has no override and follows the school-wide mode. */
const SAME_AS_SCHOOL = "school";
type GradeModeChoice = AttendanceMode | typeof SAME_AS_SCHOOL;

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
 *
 * A grade level can take attendance differently from the school (for example once a day in KG and
 * primary, per subject in secondary). The PUT sends the complete list of overrides, or leaves the
 * field out (overrides unchanged) when the grade levels could not be loaded, so a failed read never
 * clears them.
 *
 * Until the school first saves, school days are not enforced, and the week suggested for the
 * school's country (when there is one) is offered in place of the stored default.
 */
export function AttendanceModeSection() {
  const { t } = useTranslation();
  const localName = useLocalizedName();
  const { show } = useToast();
  const settings = useQuery({
    queryKey: ATTENDANCE_SETTINGS_KEY,
    queryFn: fetchAttendanceSettings,
  });
  const gradeLevels = useQuery({ queryKey: GRADE_LEVELS_KEY, queryFn: fetchGradeLevels });
  const update = useUpdateAttendanceSettings();
  const [mode, setMode] = useState<AttendanceMode>("per_subject");
  const [days, setDays] = useState<number[]>([7, 1, 2, 3, 4]);
  // Grade level id → its override; a grade missing from the map follows the school.
  const [gradeModes, setGradeModes] = useState<ReadonlyMap<string, AttendanceMode>>(new Map());
  const [daysError, setDaysError] = useState(false);
  const hydrated = useRef(false);

  useEffect(() => {
    if (!hydrated.current && settings.data) {
      // Edit what was saved last: the pending change when there is one, else what is in force.
      const latest = settings.data.pending ?? settings.data;
      setMode(latest.attendance_mode);
      // Before the first save, offer the week suggested for the school's country.
      setDays([...(settings.data.suggested_school_days ?? latest.school_days)]);
      setGradeModes(
        new Map(
          latest.grade_level_modes.map((item) => [item.grade_level_id, item.attendance_mode]),
        ),
      );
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

  function setGradeMode(gradeLevelId: string, choice: GradeModeChoice) {
    setGradeModes((current) => {
      const next = new Map(current);
      if (choice === SAME_AS_SCHOOL) next.delete(gradeLevelId);
      else next.set(gradeLevelId, choice);
      return next;
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (days.length === 0) {
      setDaysError(true);
      return;
    }
    // The complete list of overrides, for the school's grades (an archived grade's override, which
    // the card doesn't show, is kept as it was); without the grade list the field is left out so the
    // saved overrides stay as they are.
    const gradeLevelModes = gradeLevels.data?.flatMap((grade) => {
      const override = gradeModes.get(grade.id);
      return override ? [{ grade_level_id: grade.id, attendance_mode: override }] : [];
    });
    update.mutate(
      {
        attendance_mode: mode,
        school_days: days,
        ...(gradeLevelModes ? { grade_level_modes: gradeLevelModes } : {}),
      },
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
  const neverSaved = settings.data?.saved_at === null;
  const suggested = Boolean(settings.data?.suggested_school_days);
  const grades = (gradeLevels.data ?? []).filter((grade) => grade.archived_at === null);
  const gradeModeOptions: SelectOption<GradeModeChoice>[] = [
    { value: SAME_AS_SCHOOL, label: t("adminSchool.settings.attendanceMode.sameAsSchool") },
    ...MODES.map((value) => ({
      value,
      label: t(`adminSchool.settings.attendanceMode.modes.${value}`),
    })),
  ];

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
      {grades.length > 0 ? (
        <fieldset className="settings-card__grades">
          <legend>{t("adminSchool.settings.attendanceMode.byGradeLabel")}</legend>
          <p className="settings-card__description">
            {t("adminSchool.settings.attendanceMode.byGradeHelp")}
          </p>
          {grades.map((grade) => (
            <Select<GradeModeChoice>
              key={grade.id}
              label={localName(grade.name, grade.name_ar)}
              options={gradeModeOptions}
              value={gradeModes.get(grade.id) ?? SAME_AS_SCHOOL}
              onChange={(choice) => setGradeMode(grade.id, choice)}
              disabled={loading}
            />
          ))}
        </fieldset>
      ) : null}
      <fieldset className="settings-card__days">
        <legend>{t("adminSchool.settings.attendanceMode.daysLabel")}</legend>
        <p className="settings-card__description">
          {t("adminSchool.settings.attendanceMode.daysHelp")}
        </p>
        {suggested ? (
          <p className="settings-card__description" data-testid="attendance-days-suggested">
            {t("adminSchool.settings.attendanceMode.daysSuggested")}
          </p>
        ) : null}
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
      {neverSaved ? (
        <p className="settings-card__description" data-testid="attendance-days-not-enforced">
          {t("adminSchool.settings.attendanceMode.notEnforced")}
        </p>
      ) : null}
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
