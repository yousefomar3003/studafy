import { Chip, Table } from "@studafy/ui";
import { Link } from "react-router-dom";

import { useFormatters, useLocalizedName, useTranslation } from "../../lib/i18n";

import type { DailyRegister, DailySection } from "./queries";
import type { ChipVariant } from "@studafy/ui";

export type RegisterState = "notStarted" | "inProgress" | "submitted";

export function registerState(
  register: Pick<NonNullable<DailyRegister>, "status"> | null | undefined,
): RegisterState {
  if (!register) return "notStarted";
  return register.status === "submitted" || register.status === "locked"
    ? "submitted"
    : "inProgress";
}

/** A submitted register reads as done (filled); anything still to do stays outlined. */
export const STATE_VARIANT: Record<RegisterState, ChipVariant> = {
  notStarted: "outlined",
  inProgress: "outlined",
  submitted: "filled",
};

export function sectionRegisterPath(sectionId: string, date: string): string {
  return `/portal/attendance/sections/${sectionId}/register?date=${date}`;
}

/**
 * The day's registers of the grades that take attendance once a day (000280): one row per section
 * the caller may take (`GET /api/attendance/daily-sections`), with its students, homeroom teacher
 * and register state. On a day that is not a school day nothing can be started; a register that
 * already exists can still be viewed.
 */
export function SectionRegisters({
  date,
  sections,
  loading,
  error,
  canTake,
  isSchoolDay,
}: {
  date: string;
  sections: readonly DailySection[];
  loading: boolean;
  error: boolean;
  canTake: boolean;
  isSchoolDay: boolean;
}) {
  const { t } = useTranslation();
  const localName = useLocalizedName();
  const { formatNumber } = useFormatters();

  return (
    <Table caption={t("attendanceOffice.home.sectionsCaption", { date })}>
      <Table.Header>
        <Table.Row>
          <Table.HeaderCell>{t("attendanceOffice.home.columns.section")}</Table.HeaderCell>
          <Table.HeaderCell>{t("attendanceOffice.home.columns.students")}</Table.HeaderCell>
          <Table.HeaderCell>{t("attendanceOffice.home.columns.homeroom")}</Table.HeaderCell>
          <Table.HeaderCell>{t("attendanceOffice.home.columns.register")}</Table.HeaderCell>
          <Table.HeaderCell>{t("attendanceOffice.home.columns.action")}</Table.HeaderCell>
        </Table.Row>
      </Table.Header>
      <Table.Body
        columnCount={5}
        loading={loading}
        empty={
          error
            ? t("attendanceOffice.home.sectionsError")
            : t("attendanceOffice.home.sectionsEmpty")
        }
      >
        {sections.map((section) => {
          const label = t("attendanceOffice.home.sectionLabel", {
            grade: localName(section.grade_level_name, section.grade_level_name_ar),
            section: localName(section.name, section.name_ar),
          });
          const state = registerState(section.register);
          // Nothing to view before a register exists; on a closed day an existing one is view-only.
          const action = canTake && isSchoolDay ? state : state === "notStarted" ? null : "view";
          return (
            <Table.Row key={section.section_id}>
              <Table.Cell>{label}</Table.Cell>
              <Table.Cell>{formatNumber(section.student_count)}</Table.Cell>
              <Table.Cell>
                {section.homeroom_teacher_name ?? t("attendanceOffice.home.noHomeroom")}
              </Table.Cell>
              <Table.Cell>
                <Chip variant={STATE_VARIANT[state]}>{t(`attendanceOffice.state.${state}`)}</Chip>
              </Table.Cell>
              <Table.Cell>
                {action ? (
                  <Link
                    to={sectionRegisterPath(section.section_id, date)}
                    aria-label={t(`attendanceOffice.home.actionLabelSection.${action}`, {
                      section: label,
                    })}
                  >
                    {t(`attendanceOffice.home.action.${action}`)}
                  </Link>
                ) : (
                  <span className="attendance-office__muted">
                    {t("attendanceOffice.home.notTakenYet")}
                  </span>
                )}
              </Table.Cell>
            </Table.Row>
          );
        })}
      </Table.Body>
    </Table>
  );
}
