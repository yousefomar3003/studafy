import { ApiError } from "@studafy/api-client";
import { PERMISSIONS } from "@studafy/constants";
import { Button, Chip, Input, Table, useToast } from "@studafy/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";

import { usePortalBack } from "../../layouts/portal/PortalBackLink";
import { usePermissions } from "../../lib/auth";
import { useLocalizedName, useTranslation } from "../../lib/i18n";
import { CorrectionRequestModal } from "../principal/attendance/components/CorrectionRequestModal";
import { todayIso } from "../principal/school/queries";

import {
  REGISTER_DAY_ERROR_CODES,
  dailyRecordsKey,
  useDailyRegisterRecords,
  useDailySections,
  useSectionRoster,
  useSubmitDailyRegister,
  useUpdateDailyRegisterRecords,
} from "./queries";

import type { AttendanceRecord, AttendanceStatus, BatchRecordItem } from "./queries";
import type { CorrectableTimelineEntry } from "../principal/attendance/types";
import type { TFunction } from "i18next";

import "./attendance-office.css";

/** The statuses the office marks, in the order the register offers them. */
const MARKABLE: readonly Exclude<AttendanceStatus, "remote">[] = [
  "present",
  "absent",
  "late",
  "excused",
];

interface Mark {
  status: Exclude<AttendanceStatus, "remote">;
  minutesLate: string;
}

const DEFAULT_MARK: Mark = { status: "present", minutesLate: "" };

/** A translated message for the attendance-mode errors (000280); the API's detail otherwise. */
function apiErrorDescription(error: unknown, t: TFunction): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const code = REGISTER_DAY_ERROR_CODES.find((known) => known === error.code);
  if (code) return t(`attendanceOffice.errors.${code}`);
  // The API's own message says who to ask for a correction; the fallback says the same.
  if (error.code === "ATTENDANCE_EDIT_WINDOW_CLOSED") {
    return error.detail ?? t("attendanceOffice.errors.ATTENDANCE_EDIT_WINDOW_CLOSED");
  }
  return error.detail ?? error.title;
}

/** A recorded mark as the register's editable form starts it; `null` for a mark it doesn't offer. */
function markOfRecord(record: AttendanceRecord): Mark | null {
  if (record.status === "remote") return null;
  return {
    status: record.status,
    minutesLate: record.minutes_late ? String(record.minutes_late) : "",
  };
}

function batchItem(studentId: string, mark: Mark): BatchRecordItem {
  return mark.status === "late"
    ? { student_id: studentId, status: "late", minutes_late: Number(mark.minutesLate) }
    : { student_id: studentId, status: mark.status };
}

function lateWithoutMinutes(mark: Mark): boolean {
  return mark.status === "late" && !(Number.parseInt(mark.minutesLate, 10) >= 1);
}

/**
 * One section's daily register when its grade takes attendance once a day
 * (`/portal/attendance/sections/:sectionId/register?date=YYYY-MM-DD`). It works like the class
 * register ({@link ./RegisterPage}): everyone not yet recorded starts as present, "Submit register"
 * opens the day's register if needed, records the marks in batches and submits it, and a submitted
 * register offers "Correct" on each record.
 *
 * On its own day a submitted register stays editable: "Save changes" re-posts the changed marks
 * (the records endpoint is an upsert). The API refuses that from the next day with
 * `ATTENDANCE_EDIT_WINDOW_CLOSED`, whose message is shown as is.
 *
 * The day's mode, school-day status and register come from `GET /api/attendance/daily-sections`.
 * On a day that is not a school day nothing can be taken; an existing register stays viewable.
 */
export default function SectionRegisterPage() {
  const { t } = useTranslation();
  const localName = useLocalizedName();
  usePortalBack("/portal/attendance");
  const { show } = useToast();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const { sectionId = "" } = useParams();
  const [params] = useSearchParams();
  const date = params.get("date") ?? todayIso();

  const roster = useSectionRoster(sectionId);
  const daily = useDailySections(date);
  const section = daily.data?.sections.find((item) => item.section_id === sectionId);
  const register = section?.register ?? null;
  const records = useDailyRegisterRecords(register?.id);
  const submit = useSubmitDailyRegister();
  const update = useUpdateDailyRegisterRecords();
  const isSchoolDay = daily.data?.is_school_day ?? true;
  // The section's grade may take attendance differently from the school; a section the day doesn't
  // list falls back to the school-wide mode.
  const wrongMode =
    daily.data !== undefined &&
    (section?.effective_attendance_mode ?? daily.data.attendance_mode) !== "daily";
  const canTake =
    permissions.has(PERMISSIONS.ATTENDANCE_RECORD_CREATE) && isSchoolDay && !wrongMode;
  const canCorrect = permissions.has(PERMISSIONS.ATTENDANCE_RECORD_CORRECT);

  const [marks, setMarks] = useState<Map<string, Mark>>(new Map());
  const [correcting, setCorrecting] = useState<CorrectableTimelineEntry | null>(null);

  const recordByStudent = new Map(
    (records.data ?? []).map((record) => [record.student_id, record]),
  );
  // The roster arrives ordered by name.
  const students = roster.data ?? [];
  const isSubmitted = register?.status === "submitted" || register?.status === "locked";
  // A submitted register stays editable on its own day (the API re-checks the school-local day);
  // from the next day a change is a correction.
  const editingSubmitted =
    canTake && register?.status === "submitted" && register.session_date === todayIso();
  const toMark = students.filter((student) => !recordByStudent.has(student.id)).map((s) => s.id);

  const markOf = (studentId: string): Mark => {
    const record = recordByStudent.get(studentId);
    return marks.get(studentId) ?? (record && markOfRecord(record)) ?? DEFAULT_MARK;
  };
  const setMark = (studentId: string, patch: Partial<Mark>) =>
    setMarks((current) => new Map(current).set(studentId, { ...markOf(studentId), ...patch }));

  // Same-day edit: the recorded students whose mark changed, and anyone not recorded yet.
  const changed = editingSubmitted
    ? students
        .map((student) => student.id)
        .filter((studentId) => {
          const record = recordByStudent.get(studentId);
          if (!record) return true;
          const mark = marks.get(studentId);
          if (!mark) return false;
          return (
            mark.status !== record.status ||
            (mark.status === "late" && Number(mark.minutesLate) !== record.minutes_late)
          );
        })
    : [];
  const lateMissingMinutes = (editingSubmitted ? changed : toMark).filter((id) =>
    lateWithoutMinutes(markOf(id)),
  );

  const handleSaveChanges = () => {
    if (!register) return;
    if (lateMissingMinutes.length > 0) {
      show({ variant: "error", title: t("attendanceOffice.register.lateNeedsMinutes") });
      return;
    }
    update.mutate(
      {
        registerId: register.id,
        date,
        records: changed.map((studentId) => batchItem(studentId, markOf(studentId))),
      },
      {
        onSuccess: () => {
          setMarks(new Map());
          show({ variant: "success", title: t("attendanceOffice.register.changesSaved") });
        },
        onError: (error) =>
          show({
            variant: "error",
            title: t("attendanceOffice.register.saveChangesFailed"),
            description: apiErrorDescription(error, t),
          }),
      },
    );
  };

  const handleSubmit = () => {
    if (lateMissingMinutes.length > 0) {
      show({ variant: "error", title: t("attendanceOffice.register.lateNeedsMinutes") });
      return;
    }
    const batch = toMark.map((studentId) => batchItem(studentId, markOf(studentId)));
    submit.mutate(
      { sectionId, date, existingRegister: register, records: batch },
      {
        onSuccess: () => {
          setMarks(new Map());
          show({ variant: "success", title: t("attendanceOffice.register.submitted") });
        },
        onError: (error) =>
          show({
            variant: "error",
            title: t("attendanceOffice.register.submitFailed"),
            description: apiErrorDescription(error, t),
          }),
      },
    );
  };

  const openCorrection = (record: AttendanceRecord) =>
    setCorrecting({
      recordId: record.id,
      date,
      // The correction form offers the four statuses the office marks; a "remote" record (taken on
      // mobile) starts the form at present.
      status: record.status === "remote" ? "present" : record.status,
      minutesLate: record.minutes_late,
      reason: record.reason,
      version: 1,
      outOfWindow: false,
    });

  const isPending = roster.isPending || daily.isPending;
  const sectionLabel = section
    ? t("attendanceOffice.home.sectionLabel", {
        grade: localName(section.grade_level_name, section.grade_level_name_ar),
        section: localName(section.name, section.name_ar),
      })
    : "";
  const title = t("attendanceOffice.register.title", { class: sectionLabel, date });

  return (
    <>
      <h1>{title}</h1>
      {!isSchoolDay ? (
        <p role="status" className="attendance-office__notice">
          {t("attendanceOffice.register.notSchoolDay", { date })}
        </p>
      ) : wrongMode ? (
        <p role="status" className="attendance-office__notice">
          {t("attendanceOffice.register.wrongMode", { date })}
        </p>
      ) : null}
      <p>
        {!canTake
          ? t("attendanceOffice.register.viewOnlyDescription")
          : editingSubmitted
            ? t("attendanceOffice.register.submittedEditableDescription")
            : isSubmitted
              ? t("attendanceOffice.register.submittedDescription")
              : t("attendanceOffice.register.description")}
      </p>

      {editingSubmitted ? (
        <div className="attendance-office__toolbar">
          <Button
            onClick={handleSaveChanges}
            loading={update.isPending}
            disabled={changed.length === 0}
          >
            {t("attendanceOffice.register.saveChanges")}
          </Button>
        </div>
      ) : null}

      {canTake && !isSubmitted && toMark.length > 0 ? (
        <div className="attendance-office__toolbar">
          <Button
            variant="secondary"
            onClick={() =>
              setMarks(new Map(toMark.map((id) => [id, { status: "present", minutesLate: "" }])))
            }
          >
            {t("attendanceOffice.register.markAllPresent")}
          </Button>
          <Button onClick={handleSubmit} loading={submit.isPending}>
            {t("attendanceOffice.register.submit", { count: toMark.length })}
          </Button>
        </div>
      ) : null}

      {/* Everyone already recorded but the register never submitted: it still has to be submitted
          to count. */}
      {canTake && !isSubmitted && register && toMark.length === 0 && students.length > 0 ? (
        <div className="attendance-office__toolbar">
          <Button onClick={handleSubmit} loading={submit.isPending}>
            {t("attendanceOffice.register.submitRecorded")}
          </Button>
        </div>
      ) : null}

      <Table caption={title}>
        <Table.Header>
          <Table.Row>
            <Table.HeaderCell>{t("attendanceOffice.register.columns.student")}</Table.HeaderCell>
            <Table.HeaderCell>{t("attendanceOffice.register.columns.status")}</Table.HeaderCell>
            <Table.HeaderCell>{t("attendanceOffice.register.columns.detail")}</Table.HeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body
          columnCount={3}
          loading={isPending}
          empty={
            roster.isError
              ? t("attendanceOffice.register.sectionError")
              : t("attendanceOffice.register.sectionEmpty")
          }
        >
          {students.map(({ id: studentId, name }) => {
            const record = recordByStudent.get(studentId);
            // On the register's own day a submitted mark stays editable (a "remote" mark, which
            // the register doesn't offer, stays as it is and can be corrected).
            if (record && !(editingSubmitted && markOfRecord(record))) {
              return (
                <Table.Row key={studentId}>
                  <Table.Cell>{name}</Table.Cell>
                  <Table.Cell>
                    <Chip variant="filled">{t(`attendanceOffice.status.${record.status}`)}</Chip>
                  </Table.Cell>
                  <Table.Cell>
                    {record.status === "late" && record.minutes_late
                      ? t("attendanceOffice.register.minutesLateValue", {
                          count: record.minutes_late,
                        })
                      : null}
                    {isSubmitted && canCorrect ? (
                      <Button
                        variant="tertiary"
                        onClick={() => openCorrection(record)}
                        aria-label={t("attendanceOffice.register.correctLabel", { student: name })}
                      >
                        {t("attendanceOffice.register.correct")}
                      </Button>
                    ) : isSubmitted ? null : (
                      <span className="attendance-office__muted">
                        {t("attendanceOffice.register.alreadyRecorded")}
                      </span>
                    )}
                  </Table.Cell>
                </Table.Row>
              );
            }

            if (!canTake) {
              return (
                <Table.Row key={studentId}>
                  <Table.Cell>{name}</Table.Cell>
                  <Table.Cell>
                    <span className="attendance-office__muted">
                      {t("attendanceOffice.register.notRecorded")}
                    </span>
                  </Table.Cell>
                  <Table.Cell />
                </Table.Row>
              );
            }

            const mark = markOf(studentId);
            return (
              <Table.Row key={studentId}>
                <Table.Cell>{name}</Table.Cell>
                <Table.Cell>
                  <div
                    role="radiogroup"
                    aria-label={t("attendanceOffice.register.statusFor", { student: name })}
                    className="attendance-office__statuses"
                  >
                    {MARKABLE.map((status) => (
                      <button
                        key={status}
                        type="button"
                        role="radio"
                        aria-checked={mark.status === status}
                        className="attendance-office__status"
                        data-status={status}
                        disabled={
                          (isSubmitted && !editingSubmitted) || submit.isPending || update.isPending
                        }
                        onClick={() => setMark(studentId, { status })}
                      >
                        {t(`attendanceOffice.status.${status}`)}
                      </button>
                    ))}
                  </div>
                </Table.Cell>
                <Table.Cell>
                  {mark.status === "late" ? (
                    <Input
                      type="number"
                      min={1}
                      label={t("attendanceOffice.register.minutesLate")}
                      value={mark.minutesLate}
                      error={
                        lateMissingMinutes.includes(studentId) && mark.minutesLate !== ""
                          ? t("attendanceOffice.register.minutesLateInvalid")
                          : undefined
                      }
                      onChange={(event) => setMark(studentId, { minutesLate: event.target.value })}
                    />
                  ) : null}
                </Table.Cell>
              </Table.Row>
            );
          })}
        </Table.Body>
      </Table>

      <CorrectionRequestModal
        entry={correcting}
        canOverride={permissions.has(PERMISSIONS.ATTENDANCE_CORRECTION_OVERRIDE)}
        onClose={() => setCorrecting(null)}
        onSubmitted={() => {
          setCorrecting(null);
          if (register)
            void queryClient.invalidateQueries({ queryKey: dailyRecordsKey(register.id) });
          show({ variant: "success", title: t("attendanceOffice.register.corrected") });
        }}
      />
    </>
  );
}
