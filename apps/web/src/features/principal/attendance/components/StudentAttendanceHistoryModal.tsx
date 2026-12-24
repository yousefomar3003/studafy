import { PERMISSIONS } from "@studafy/constants";
import { Button, Modal } from "@studafy/ui";

import { usePermissions } from "../../../../lib/auth";
import { useFormatters, useLocalizedName, useTranslation } from "../../../../lib/i18n";
import { ONE_DECIMAL_PERCENT_OPTIONS } from "../../format";
import { useRecordHistory, useStudentTimeline } from "../hooks/useAttendanceData";

import { AttendanceStatusBadge } from "./DailyAttendanceGrid";

import type { AttendanceMatrixRow, CorrectableTimelineEntry } from "../types";

export interface StudentAttendanceHistoryModalProps {
  /** The student's row in the daily table; null closes the modal. */
  row: AttendanceMatrixRow | null;
  startDate: string;
  endDate: string;
  onClose: () => void;
  onRequestCorrection: (entry: CorrectableTimelineEntry) => void;
}

export function StudentAttendanceHistoryModal({
  row,
  startDate,
  endDate,
  onClose,
  onRequestCorrection,
}: StudentAttendanceHistoryModalProps) {
  const { t } = useTranslation();
  const localName = useLocalizedName();
  const { formatNumber } = useFormatters();
  const permissions = usePermissions();
  const canCorrect = permissions.has(PERMISSIONS.ATTENDANCE_RECORD_CORRECT);
  const recordId = row?.recordId ?? null;
  const days = useStudentTimeline(row, startDate, endDate);
  const history = useRecordHistory(recordId);

  const timeline =
    days.data?.map((entry) => {
      if (entry.recordId !== recordId || !history.data) return entry;
      const latest = history.data.entries.at(-1);
      return latest
        ? {
            ...entry,
            status: latest.status === "remote" ? entry.status : latest.status,
            minutesLate: latest.minutes_late,
            reason: latest.reason,
            version: latest.version,
            outOfWindow: latest.out_of_window,
          }
        : entry;
    }) ?? [];

  return (
    <Modal
      open={row !== null}
      onClose={onClose}
      title={row?.studentName ?? t("principal.attendance.history.fallbackTitle")}
      description={
        row
          ? t("principal.attendance.history.description", {
              admissionNumber: row.admissionNumber ?? "—",
              classCode: `${localName(row.gradeName, row.gradeNameAr)} · ${localName(row.sectionName, row.sectionNameAr)}`,
              percent:
                row.attendancePercent === null
                  ? "—"
                  : formatNumber(row.attendancePercent / 100, ONE_DECIMAL_PERCENT_OPTIONS),
            })
          : t("principal.attendance.history.loadingDescription")
      }
    >
      <Modal.Body>
        {days.isPending ? <p role="status">{t("principal.attendance.history.loading")}</p> : null}
        {days.isError ? <p role="alert">{t("principal.attendance.history.error")}</p> : null}
        {days.data?.length === 0 ? <p>{t("principal.attendance.history.empty")}</p> : null}
        <ol className="attendance-timeline">
          {timeline.map((entry) => (
            <li key={entry.date}>
              <div>
                <strong>{entry.date}</strong>
                <AttendanceStatusBadge status={entry.status} />
                {entry.minutesLate ? (
                  <span>
                    {t("principal.attendance.history.minutesLate", {
                      count: entry.minutesLate,
                      formatted: formatNumber(entry.minutesLate),
                    })}
                  </span>
                ) : null}
                {entry.reason ? <small>{entry.reason}</small> : null}
                {entry.version !== null ? (
                  <small>
                    {t(
                      entry.outOfWindow
                        ? "principal.attendance.history.versionOverride"
                        : "principal.attendance.history.version",
                      { version: entry.version },
                    )}
                  </small>
                ) : null}
              </div>
              {canCorrect && entry.recordId !== null ? (
                <Button
                  variant="tertiary"
                  onClick={() => onRequestCorrection({ ...entry, recordId: entry.recordId! })}
                >
                  {t("principal.attendance.history.requestCorrection")}
                </Button>
              ) : (
                <span className="attendance-readonly-badge">
                  {t("principal.attendance.history.readOnly")}
                </span>
              )}
            </li>
          ))}
        </ol>
      </Modal.Body>
    </Modal>
  );
}
