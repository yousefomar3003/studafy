import { api } from "../../../../lib/api";

import type {
  AttendanceDay,
  AttendanceExportJob,
  AttendanceFilters,
  AttendanceMatrixRow,
  AttendanceRecordHistory,
  AttendanceStatus,
  AttendanceSummary,
  AttendanceTimelineEntry,
  CorrectedAttendanceRecord,
} from "../types";
import type { components } from "@studafy/api-client";

type DailySections = components["schemas"]["DailyAttendanceSections"];
type SectionRoster = components["schemas"]["AttendanceSectionRoster"];
type AttendanceRecord = components["schemas"]["AttendanceRecord"];
type StudentSummaryItem = components["schemas"]["AttendanceReportStudentSummaryItem"];
type StudentAttendanceDays = components["schemas"]["StudentAttendanceDays"];

function scope(filters: AttendanceFilters) {
  return filters.termId
    ? { term_id: filters.termId }
    : { start_date: filters.startDate, end_date: filters.endDate };
}

export async function fetchAttendanceSummary(
  filters: AttendanceFilters,
  groupBy: "class" | "student",
): Promise<AttendanceSummary> {
  const { data } = await api.GET("/api/attendance/reports/summary", {
    params: {
      query: {
        ...scope(filters),
        group_by: groupBy,
        limit: 500,
        offset: 0,
        ...(filters.classId ? { class_id: filters.classId } : {}),
      },
    },
  });
  if (!data) throw new Error("Attendance summary returned no data.");
  // The generated readonly-array response loses Array prototype members through openapi-fetch's
  // recursive response transform. Restore the concrete schema type at this boundary (same seam as
  // the established principal attendance query adapter).
  return data as AttendanceSummary;
}

export async function createAttendanceExport(
  filters: AttendanceFilters,
  fileFormat: "xlsx" | "pdf",
): Promise<AttendanceExportJob> {
  const { data } = await api.POST("/api/attendance/reports/export", {
    body: {
      ...scope(filters),
      file_format: fileFormat,
      group_by: filters.view === "class" ? "class" : "student",
      trend_interval: filters.interval === "term" ? "month" : filters.interval,
      ...(filters.classId ? { class_id: filters.classId } : {}),
    },
  });
  if (!data) throw new Error("Export request returned no job.");
  return data;
}

export async function fetchAttendanceExport(jobId: string): Promise<AttendanceExportJob> {
  const { data } = await api.GET("/api/attendance/reports/export/{jobId}", {
    params: { path: { jobId } },
  });
  if (!data) throw new Error("Export job returned no data.");
  return data;
}

export async function fetchRecordHistory(recordId: string): Promise<AttendanceRecordHistory> {
  const { data } = await api.GET("/api/attendance/records/{recordId}/history", {
    params: { path: { recordId } },
  });
  if (!data) throw new Error("Attendance history returned no data.");
  return data as AttendanceRecordHistory;
}

export async function correctAttendanceRecord(
  recordId: string,
  input: {
    status: "present" | "absent" | "late" | "excused";
    minutes_late?: number | null;
    reason: string;
  },
): Promise<CorrectedAttendanceRecord> {
  const { data } = await api.PATCH("/api/attendance/records/{recordId}", {
    params: { path: { recordId } },
    body: input,
  });
  if (!data) throw new Error("Correction returned no data.");
  return data;
}

const SUMMARY_PAGE_SIZE = 500;
const MAX_PAGES = 50;
/** Rosters and registers are read one section at a time; cap how many run at once. */
const SECTION_CONCURRENCY = 6;

/** The API also marks a student remote; reports count that as present, and so does this view. */
function toStatus(status: AttendanceRecord["status"]): AttendanceStatus {
  return status === "remote" ? "present" : status;
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Every student's summary for the query, paged through so a large school comes back whole. */
async function fetchStudentSummaries(
  query: { term_id: string } | { start_date: string; end_date: string },
  classId: string | undefined,
): Promise<Map<string, StudentSummaryItem>> {
  const byStudent = new Map<string, StudentSummaryItem>();
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { data } = await api.GET("/api/attendance/reports/summary", {
      params: {
        query: {
          ...query,
          group_by: "student",
          limit: SUMMARY_PAGE_SIZE,
          offset: page * SUMMARY_PAGE_SIZE,
          ...(classId ? { class_id: classId } : {}),
        },
      },
    });
    if (!data) throw new Error("Attendance summary returned no data.");
    const summary = data as AttendanceSummary;
    for (const item of summary.items) {
      if (item.group_by === "student") byStudent.set(item.student_id, item);
    }
    if (summary.items.length < SUMMARY_PAGE_SIZE || byStudent.size >= summary.pagination.total) {
      break;
    }
  }
  return byStudent;
}

/** A student's mark from a one-day summary: that day counts once, so one count is set. */
function dayStatus(item: StudentSummaryItem | undefined): AttendanceStatus | null {
  if (!item || item.total_records === 0) return null;
  if (item.absent_count > 0) return "absent";
  if (item.late_count > 0) return "late";
  if (item.excused_count > 0) return "excused";
  return "present";
}

/**
 * The daily table for the filter's last day: every student on a section roster, with the day's
 * mark and their absence rates over the filter's range. The mark is the section's daily-register
 * record when one was taken (with minutes late, and correctable); otherwise the day as the reports
 * count it, which folds subject registers in a per-subject school.
 *
 * Every section is listed (`all_modes`), whatever mode its grade takes attendance in: the default
 * list is the daily-register sections only, which in a per-subject school is none at all.
 */
export async function fetchAttendanceDay(filters: AttendanceFilters): Promise<AttendanceDay> {
  const date = filters.endDate;
  const { data } = await api.GET("/api/attendance/daily-sections", {
    params: { query: { date, all_modes: "true" } },
  });
  if (!data) throw new Error("Daily sections returned no data.");
  const sections = (data as DailySections).sections;

  const [rosters, registers, daySummaries, rangeSummaries] = await Promise.all([
    mapLimit(sections, SECTION_CONCURRENCY, async (section) => {
      const { data: roster } = await api.GET("/api/attendance/sections/{sectionId}/roster", {
        params: { path: { sectionId: section.section_id } },
      });
      return (roster as SectionRoster | undefined)?.students ?? [];
    }),
    mapLimit(sections, SECTION_CONCURRENCY, async (section) => {
      const register = section.register;
      if (!register || register.status === "cancelled" || register.status === "draft") {
        return [] as AttendanceRecord[];
      }
      const { data: records } = await api.GET(
        "/api/attendance/daily-registers/{registerId}/records",
        { params: { path: { registerId: register.id } } },
      );
      return (records?.records ?? []) as AttendanceRecord[];
    }),
    fetchStudentSummaries({ start_date: date, end_date: date }, filters.classId),
    fetchStudentSummaries(scope(filters), filters.classId),
  ]);

  const rows: AttendanceMatrixRow[] = [];
  const seen = new Set<string>();
  sections.forEach((section, index) => {
    const records = new Map(registers[index]!.map((record) => [record.student_id, record]));
    for (const student of rosters[index]!) {
      // A class drill-down shows only the students that class's registers counted.
      if (filters.classId && !rangeSummaries.has(student.id)) continue;
      if (seen.has(student.id)) continue;
      seen.add(student.id);
      const record = records.get(student.id);
      const range = rangeSummaries.get(student.id);
      const day = daySummaries.get(student.id);
      rows.push({
        recordId: record?.id ?? null,
        studentId: student.id,
        studentName: student.name,
        admissionNumber: range?.admission_number ?? day?.admission_number ?? null,
        gradeId: section.grade_level_id,
        gradeName: section.grade_level_name,
        gradeNameAr: section.grade_level_name_ar,
        sectionId: section.section_id,
        sectionName: section.name,
        sectionNameAr: section.name_ar,
        sessionDate: date,
        status: record ? toStatus(record.status) : dayStatus(day),
        minutesLate: record?.minutes_late ?? null,
        absentPercent: range?.absent_percent ?? 0,
        excusedPercent: range?.excused_percent ?? 0,
        attendancePercent:
          range && range.total_records > 0 ? range.present_percent + range.late_percent : null,
      });
    }
  });

  const grades = new Map<string, { name: string; name_ar: string | null }>();
  for (const section of sections) {
    grades.set(section.grade_level_id, {
      name: section.grade_level_name,
      name_ar: section.grade_level_name_ar,
    });
  }
  return {
    date,
    rows,
    metadata: {
      grades: [...grades].map(([id, grade]) => ({ id, ...grade })),
      sections: sections.map((section) => ({
        id: section.section_id,
        name: section.name,
        name_ar: section.name_ar,
        gradeId: section.grade_level_id,
      })),
    },
  };
}

/**
 * One student's school days in the range, newest first, in either attendance mode. A day has a
 * record id only when it is the table's daily-register record, the one mark this view can correct.
 */
export async function fetchStudentTimeline(
  studentId: string,
  startDate: string,
  endDate: string,
  known: { date: string; recordId: string; minutesLate: number | null } | null,
): Promise<AttendanceTimelineEntry[]> {
  const { data } = await api.GET("/api/attendance/students/{studentId}/days", {
    params: { path: { studentId }, query: { start_date: startDate, end_date: endDate } },
  });
  if (!data) throw new Error("Student attendance days returned no data.");
  return (data as StudentAttendanceDays).days.map((day) => {
    const isKnown = known !== null && day.source === "daily" && day.date === known.date;
    return {
      recordId: isKnown ? known.recordId : null,
      date: day.date,
      status: toStatus(day.status),
      minutesLate: isKnown ? known.minutesLate : null,
      reason: null,
      version: null,
      outOfWindow: false,
    };
  });
}
