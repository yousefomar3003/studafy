import { api } from "../../../lib/api";

import type { components } from "@studafy/api-client";

export type SchoolSettings = components["schemas"]["SchoolSettings"];
export type MyProfile = components["schemas"]["UserListItem"];

// ---------------------------------------------------------------------------
// Query keys
// ---------------------------------------------------------------------------

export const SCHOOL_SETTINGS_KEY = ["settings", "school"] as const;

export function myProfileQueryKey(userId: string) {
  return ["settings", "profile", userId] as const;
}

// ---------------------------------------------------------------------------
// School-wide settings (locale, timezone, grading scheme, attendance alerts)
// ---------------------------------------------------------------------------

export async function fetchSchoolSettings(): Promise<SchoolSettings> {
  const { data } = await api.GET("/api/schools/current/settings");
  if (!data) throw new Error("School settings fetch returned no data.");
  return data;
}

// ---------------------------------------------------------------------------
// The signed-in admin's own profile
// ---------------------------------------------------------------------------

export async function fetchMyProfile(userId: string): Promise<MyProfile> {
  const { data } = await api.GET("/api/users/{userId}", { params: { path: { userId } } });
  if (!data) throw new Error("Profile fetch returned no data.");
  // `readonly UserWithRoles["roles"]` loses its array prototype through the generated response type
  // here — a pre-existing `@studafy/api-client` typing gap (see admin/users/queries.ts and
  // admin/timetable/queries.ts for the same cast). The shape is identical; this just restores it.
  return data as MyProfile;
}

// ---------------------------------------------------------------------------
// Attendance mode and school days (`GET/PUT /api/attendance/settings`)
// ---------------------------------------------------------------------------

export type AttendanceSettings = components["schemas"]["AttendanceSettings"];
export type AttendanceMode = AttendanceSettings["attendance_mode"];

export const ATTENDANCE_SETTINGS_KEY = ["settings", "attendance"] as const;

export async function fetchAttendanceSettings(): Promise<AttendanceSettings> {
  const { data } = await api.GET("/api/attendance/settings");
  if (!data) throw new Error("Attendance settings fetch returned no data.");
  // Same generated-response array typing gap as `fetchMyProfile`; the shape is identical.
  return data as AttendanceSettings;
}

// ---------------------------------------------------------------------------
// School identity (`GET /api/schools/current/identity`)
// ---------------------------------------------------------------------------

export type SchoolIdentity = components["schemas"]["SchoolIdentity"];

export const SCHOOL_IDENTITY_KEY = ["settings", "identity"] as const;

export async function fetchSchoolIdentity(): Promise<SchoolIdentity> {
  const { data } = await api.GET("/api/schools/current/identity");
  if (!data) throw new Error("School identity fetch returned no data.");
  return data;
}
