import type { components } from "@studafy/api-client";

export type AttendanceSummary = components["schemas"]["AttendanceReportSummary"];
export type AttendanceExportJob = components["schemas"]["AttendanceReportExportJob"];
export type AttendanceRecordHistory = components["schemas"]["AttendanceRecordHistory"];
export type CorrectedAttendanceRecord = components["schemas"]["CorrectedAttendanceRecord"];
export type AttendanceStatus = "present" | "absent" | "late" | "excused";
export type TrendInterval = "day" | "week" | "month" | "term";
export type DashboardView = "school" | "class";

export interface AttendanceFilters {
  view: DashboardView;
  startDate: string;
  endDate: string;
  termId?: string;
  classId?: string;
  grade?: string;
  sectionId?: string;
  status?: AttendanceStatus;
  interval: TrendInterval;
  breachesOnly: boolean;
}

/**
 * One student's row in the daily table: their section, their mark on the table's day (null when no
 * register counted them that day) and their absence rates over the filter's range.
 */
export interface AttendanceMatrixRow {
  /** The day's daily-register record, when the section took one; the only correctable mark. */
  recordId: string | null;
  studentId: string;
  studentName: string;
  admissionNumber: string | null;
  gradeId: string;
  gradeName: string;
  /** Arabic names, shown instead of the English ones in an Arabic UI when set. */
  gradeNameAr?: string | null;
  sectionId: string;
  sectionName: string;
  sectionNameAr?: string | null;
  sessionDate: string;
  status: AttendanceStatus | null;
  minutesLate: number | null;
  absentPercent: number;
  excusedPercent: number;
  /** Present plus late over the range; null when the student has no counted day in it. */
  attendancePercent: number | null;
}

export interface AttendanceTimelineEntry {
  /** Null for a day folded from subject registers or without a known record: not correctable. */
  recordId: string | null;
  date: string;
  status: AttendanceStatus;
  minutesLate: number | null;
  reason: string | null;
  /** Known only once the record's history is read. */
  version: number | null;
  outOfWindow: boolean;
}

/** A timeline entry backed by a record, which a correction can change. */
export type CorrectableTimelineEntry = AttendanceTimelineEntry & { recordId: string };

export interface AttendanceMetadata {
  grades: { id: string; name: string; name_ar: string | null }[];
  sections: { id: string; name: string; name_ar: string | null; gradeId: string }[];
}

/** The daily table's data: the day's rows and the grades and sections they span. */
export interface AttendanceDay {
  date: string;
  rows: AttendanceMatrixRow[];
  metadata: AttendanceMetadata;
}
