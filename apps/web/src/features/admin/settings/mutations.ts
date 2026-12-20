import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "../../../lib/api";
import { uploadFileToPresignedUrl } from "../../../lib/upload";
import { TIMETABLE_SETTINGS_KEY } from "../timetable/queries";

import { ATTENDANCE_SETTINGS_KEY, SCHOOL_IDENTITY_KEY, SCHOOL_SETTINGS_KEY } from "./queries";

import type { AttendanceSettings, SchoolIdentity, SchoolSettings } from "./queries";
import type { components } from "@studafy/api-client";

export type UpdateSchoolSettingsBody = components["schemas"]["UpdateSchoolSettings"];

/**
 * `PATCH /api/schools/current/settings` — callers pass only the fields their section owns; the
 * server `COALESCE`s everything else to its current value (see `service.ts`), so a section never
 * has to know the current value of a field it doesn't render. The response is the full row, written
 * straight into the cache — every section reads from the same `SCHOOL_SETTINGS_KEY`, so one save
 * updates what every other section displays without a refetch.
 */
export function useUpdateSchoolSettings() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (patch: UpdateSchoolSettingsBody) => {
      const { data } = await api.PATCH("/api/schools/current/settings", { body: patch });
      if (!data) throw new Error("School settings update returned no data.");
      return data as SchoolSettings;
    },
    onSuccess: (settings) => {
      queryClient.setQueryData(SCHOOL_SETTINGS_KEY, settings);
    },
  });
}

export type UpdateAttendanceSettingsBody = components["schemas"]["UpdateAttendanceSettingsBody"];

/**
 * `PUT /api/attendance/settings` — the attendance mode and the school days. The school days are the
 * timetable's school week (the same `school_settings.school_days`), so the timetable's cached week
 * is refreshed too.
 */
export function useUpdateAttendanceSettings() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (body: UpdateAttendanceSettingsBody) => {
      const { data } = await api.PUT("/api/attendance/settings", { body });
      if (!data) throw new Error("Attendance settings update returned no data.");
      return data as AttendanceSettings;
    },
    onSuccess: (settings) => {
      queryClient.setQueryData(ATTENDANCE_SETTINGS_KEY, settings);
      void queryClient.invalidateQueries({ queryKey: TIMETABLE_SETTINGS_KEY });
    },
  });
}

export type ApplyExamStructureResult = components["schemas"]["ApplyExamStructureResult"];

/**
 * `POST /api/grading/exam-structure/apply` — rebuild the active year's subjects on the saved exam
 * system. Subjects that already have marks come back in `skipped` and are left as they are.
 */
export function useApplyExamStructure() {
  return useMutation({
    mutationFn: async () => {
      const { data } = await api.POST("/api/grading/exam-structure/apply");
      if (!data) throw new Error("Applying the exam system returned no data.");
      // Same generated-response array typing gap as `fetchMyProfile` (queries.ts); the shape is identical.
      return data as ApplyExamStructureResult;
    },
  });
}

export type UpdateSchoolIdentityBody = components["schemas"]["UpdateSchoolIdentity"];

/** `PATCH /api/schools/current/identity` — name, Arabic name, address and phone. */
export function useUpdateSchoolIdentity() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: UpdateSchoolIdentityBody) => {
      const { data } = await api.PATCH("/api/schools/current/identity", { body });
      if (!data) throw new Error("School identity update returned no data.");
      return data as SchoolIdentity;
    },
    onSuccess: (identity) => queryClient.setQueryData(SCHOOL_IDENTITY_KEY, identity),
  });
}

/**
 * The school's logo: staged through the storage gateway (`school.logo`), PUT to the pre-signed
 * URL, then set — the API checks the stored file again, promotes it and has it scanned.
 */
export function useSetSchoolLogo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => {
      const { data: target } = await api.POST("/api/storage/uploads/request-upload", {
        body: {
          content_class: "school.logo",
          file_name: file.name,
          content_type: file.type,
          size_bytes: file.size,
        },
      });
      if (!target) throw new Error("Upload URL missing.");
      await uploadFileToPresignedUrl(target.upload_url, file);
      const { data } = await api.PUT("/api/schools/current/identity/logo", {
        body: { upload_key: target.storage_key },
      });
      if (!data) throw new Error("Setting the logo returned no data.");
      return data as SchoolIdentity;
    },
    onSuccess: (identity) => queryClient.setQueryData(SCHOOL_IDENTITY_KEY, identity),
  });
}

/** `DELETE /api/schools/current/identity/logo`. */
export function useRemoveSchoolLogo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data } = await api.DELETE("/api/schools/current/identity/logo");
      if (!data) throw new Error("Removing the logo returned no data.");
      return data as SchoolIdentity;
    },
    onSuccess: (identity) => queryClient.setQueryData(SCHOOL_IDENTITY_KEY, identity),
  });
}
