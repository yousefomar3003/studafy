import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  correctAttendanceRecord,
  createAttendanceExport,
  fetchAttendanceExport,
  fetchAttendanceDay,
  fetchAttendanceSummary,
  fetchRecordHistory,
  fetchStudentTimeline,
} from "../api/attendanceApi";

import type { AttendanceFilters, AttendanceMatrixRow } from "../types";

export const attendanceKeys = {
  all: ["principal-attendance"] as const,
  summary: (filters: AttendanceFilters, groupBy: "class" | "student") =>
    [...attendanceKeys.all, "summary", groupBy, filters] as const,
  day: (filters: AttendanceFilters) => [...attendanceKeys.all, "day", filters] as const,
  timeline: (studentId: string, startDate: string, endDate: string) =>
    [...attendanceKeys.all, "timeline", studentId, startDate, endDate] as const,
  history: (recordId: string) => [...attendanceKeys.all, "history", recordId] as const,
};

export function useAttendanceSummary(filters: AttendanceFilters, groupBy: "class" | "student") {
  return useQuery({
    queryKey: attendanceKeys.summary(filters, groupBy),
    queryFn: () => fetchAttendanceSummary(filters, groupBy),
  });
}

/** The daily table and the grades and sections it spans. Only the range and class change it. */
export function useAttendanceDay(filters: AttendanceFilters) {
  const key: AttendanceFilters = {
    ...filters,
    grade: undefined,
    sectionId: undefined,
    status: undefined,
    breachesOnly: false,
    view: "school",
    interval: "day",
  };
  return useQuery({ queryKey: attendanceKeys.day(key), queryFn: () => fetchAttendanceDay(key) });
}

export function useStudentTimeline(
  row: AttendanceMatrixRow | null,
  startDate: string,
  endDate: string,
) {
  return useQuery({
    queryKey: attendanceKeys.timeline(row?.studentId ?? "none", startDate, endDate),
    queryFn: () =>
      fetchStudentTimeline(
        row!.studentId,
        startDate,
        endDate,
        row!.recordId
          ? { date: row!.sessionDate, recordId: row!.recordId, minutesLate: row!.minutesLate }
          : null,
      ),
    enabled: row !== null,
  });
}

export function useRecordHistory(recordId: string | null) {
  return useQuery({
    queryKey: attendanceKeys.history(recordId ?? "none"),
    queryFn: () => fetchRecordHistory(recordId!),
    enabled: recordId !== null,
    retry: false,
  });
}

export function useCorrectAttendance() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      recordId,
      status,
      minutesLate,
      reason,
    }: {
      recordId: string;
      status: "present" | "absent" | "late" | "excused";
      minutesLate?: number | null;
      reason: string;
    }) =>
      correctAttendanceRecord(recordId, {
        status,
        minutes_late: status === "late" ? minutesLate : null,
        reason,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: attendanceKeys.all });
    },
  });
}

export function useAttendanceExport(filters: AttendanceFilters) {
  const create = useMutation({
    mutationFn: (format: "xlsx" | "pdf") => createAttendanceExport(filters, format),
  });
  const jobId = create.data?.id;
  const job = useQuery({
    queryKey: [...attendanceKeys.all, "export", jobId],
    queryFn: () => fetchAttendanceExport(jobId!),
    enabled: Boolean(jobId),
    initialData: create.data,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "pending" || status === "processing" ? 1_500 : false;
    },
  });
  return { create, job: job.data, isPolling: job.isFetching };
}
