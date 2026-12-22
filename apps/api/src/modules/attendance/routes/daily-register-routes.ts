import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { PERMISSIONS, QUEUE_NAMES } from "@studafy/constants";
import { Queue } from "bullmq";
import { HTTPException } from "hono/http-exception";

import { withTenantTx } from "../../../db/tenant-tx";
import { auditAction } from "../../../middleware/auditEmitter";
import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { requireChannel } from "../../../middleware/channelGuard";
import { onlyMethods } from "../../../middleware/only-methods";
import { openApiValidationHook } from "../../../openapi/hook";
import { standardResponses } from "../../../openapi/responses";
import { AUTH_CHANNELS } from "../../auth/channels";
import { getAttendanceSettings, updateAttendanceSettings } from "../attendance-calendar";
import { listSessionRecords } from "../attendance-session-service";
import {
  getDailyRegister,
  listDailyRegisters,
  listDailySections,
  listSchoolCalendar,
  listSectionRoster,
  listStudentAttendanceDays,
  openDailyRegister,
  recordDailyRegister,
  updateDailyRegisterStatus,
} from "../daily-register-service";
import { enqueueAttendanceAlerts } from "../enqueue-alerts";
import {
  attendanceCalendarQuerySchema,
  attendanceCalendarSchema,
  attendanceSessionRecordsSchema,
  attendanceSettingsSchema,
  dailyRegisterRecordsResponseSchema,
  dailyRegisterListSchema,
  dailyRegisterQuerySchema,
  dailyRegisterRecordsBodySchema,
  dailyRegisterSchema,
  dailySectionsQuerySchema,
  dailySectionsSchema,
  openDailyRegisterBodySchema,
  registerIdParamSchema,
  sectionIdParamSchema,
  sectionRosterSchema,
  studentAttendanceDaysSchema,
  studentAttendanceQuerySchema,
  studentIdParamSchema,
  updateAttendanceSessionBodySchema,
  updateAttendanceSettingsBodySchema,
} from "../schemas";

import type { Database } from "../../../db/client";
import type { AppEnv } from "../../../middleware/requestId";
import type { RedisClient } from "../../../redis";
import type { Context } from "hono";

// Attendance mode, school days and daily registers (migration 000280). Every path here is new;
// the class-register endpoints in attendance-session-routes.ts keep their shape and behaviour.

function tenantFrom(c: Context<AppEnv>) {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

const TAG = ["Attendance"];

const getSettingsRoute = createRoute({
  method: "get",
  path: "/api/attendance/settings",
  tags: TAG,
  operationId: "getAttendanceSettings",
  summary: "Get the attendance mode and school days",
  description:
    "The attendance mode and school days in force today (school-local), and any saved change " +
    "that applies from a later day. Web and mobile.",
  security: [{ bearerAuth: [] }],
  responses: standardResponses(
    { 200: { description: "The attendance settings.", schema: attendanceSettingsSchema } },
    [401, 403, 500],
  ),
});

const updateSettingsRoute = createRoute({
  method: "put",
  path: "/api/attendance/settings",
  tags: TAG,
  operationId: "updateAttendanceSettings",
  summary: "Save the attendance mode and school days",
  description:
    "Sets how attendance is taken (per_subject or daily) and which weekdays are school days. " +
    "The school days are the timetable's school week. A change applies from the school's next " +
    "day: today's registers and every past register keep the rules they were taken under. " +
    "School admins, web only.",
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: updateAttendanceSettingsBodySchema } },
    },
  },
  responses: standardResponses(
    { 200: { description: "The saved settings.", schema: attendanceSettingsSchema } },
    [400, 401, 403, 500],
  ),
});

const calendarRoute = createRoute({
  method: "get",
  path: "/api/attendance/calendar",
  tags: TAG,
  operationId: "getAttendanceCalendar",
  summary: "Attendance mode and school-day status per date",
  description:
    "For each date in the range (at most 366 days): the attendance mode in force and whether it " +
    "is a school day. Registers can only be taken on school days.",
  security: [{ bearerAuth: [] }],
  request: { query: attendanceCalendarQuerySchema },
  responses: standardResponses(
    { 200: { description: "The calendar.", schema: attendanceCalendarSchema } },
    [400, 401, 403, 500],
  ),
});

const dailySectionsRoute = createRoute({
  method: "get",
  path: "/api/attendance/daily-sections",
  tags: TAG,
  operationId: "listDailyAttendanceSections",
  summary: "Sections to take a daily register for",
  description:
    "The sections whose daily register the caller may take on the date, each with that day's " +
    "register if one was opened, plus the day's attendance mode and whether it is a school day. " +
    "With all_modes=true, the sections of grades taking subject registers that day are listed " +
    "too. A school admin, principal or the attendance officer sees every section; a homeroom " +
    "teacher sees their own sections.",
  security: [{ bearerAuth: [] }],
  request: { query: dailySectionsQuerySchema },
  responses: standardResponses(
    { 200: { description: "The sections.", schema: dailySectionsSchema } },
    [400, 401, 403, 500],
  ),
});

const sectionRosterRoute = createRoute({
  method: "get",
  path: "/api/attendance/sections/{sectionId}/roster",
  tags: TAG,
  operationId: "getAttendanceSectionRoster",
  summary: "List a section's daily register roster",
  description:
    "The section's enrolled students with display names only, for taking its daily register. " +
    "For those who may take that register: a school admin, principal, the attendance officer or " +
    "the section's homeroom teacher.",
  security: [{ bearerAuth: [] }],
  request: { params: sectionIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The roster.", schema: sectionRosterSchema } },
    [401, 403, 404, 500],
  ),
});

const openRegisterRoute = createRoute({
  method: "post",
  path: "/api/attendance/daily-registers",
  tags: TAG,
  operationId: "openDailyAttendanceRegister",
  summary: "Open a section's daily register",
  description:
    "Opens the section's register for a date. Idempotent: an existing register for the section " +
    "and date is returned with 200. A new register needs a school day (else 422 " +
    "ATTENDANCE_NOT_SCHOOL_DAY) on which the school takes attendance once a day (else 409 " +
    "ATTENDANCE_MODE_MISMATCH).",
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: openDailyRegisterBodySchema } },
    },
  },
  responses: standardResponses(
    {
      201: { description: "A new register was opened.", schema: dailyRegisterSchema },
      200: { description: "The section's existing register.", schema: dailyRegisterSchema },
    },
    [400, 401, 403, 404, 409, 422, 500],
  ),
});

const listRegistersRoute = createRoute({
  method: "get",
  path: "/api/attendance/daily-registers",
  tags: TAG,
  operationId: "listDailyAttendanceRegisters",
  summary: "List daily registers",
  description: "Paginated daily registers the caller can see, newest first.",
  security: [{ bearerAuth: [] }],
  request: { query: dailyRegisterQuerySchema },
  responses: standardResponses(
    { 200: { description: "The registers.", schema: dailyRegisterListSchema } },
    [400, 401, 403, 500],
  ),
});

const getRegisterRoute = createRoute({
  method: "get",
  path: "/api/attendance/daily-registers/{registerId}",
  tags: TAG,
  operationId: "getDailyAttendanceRegister",
  summary: "Get a daily register",
  description: "A single daily register by id.",
  security: [{ bearerAuth: [] }],
  request: { params: registerIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The register.", schema: dailyRegisterSchema } },
    [401, 403, 404, 500],
  ),
});

const updateRegisterRoute = createRoute({
  method: "patch",
  path: "/api/attendance/daily-registers/{registerId}",
  tags: TAG,
  operationId: "updateDailyAttendanceRegisterStatus",
  summary: "Update a daily register's status",
  description:
    "Moves the register through its lifecycle, as for a class register: draft → open | " +
    "cancelled, open → submitted | cancelled, submitted → locked. Submitting tells the parents of " +
    "absent and late students.",
  security: [{ bearerAuth: [] }],
  request: {
    params: registerIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: updateAttendanceSessionBodySchema } },
    },
  },
  responses: standardResponses(
    { 200: { description: "The updated register.", schema: dailyRegisterSchema } },
    [400, 401, 403, 404, 409, 500],
  ),
});

const listRegisterRecordsRoute = createRoute({
  method: "get",
  path: "/api/attendance/daily-registers/{registerId}/records",
  tags: TAG,
  operationId: "listDailyAttendanceRegisterRecords",
  summary: "List the records taken in a daily register",
  description: "Every record already taken in the register, ordered by student.",
  security: [{ bearerAuth: [] }],
  request: { params: registerIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The records.", schema: attendanceSessionRecordsSchema } },
    [401, 403, 404, 500],
  ),
});

const recordRegisterRoute = createRoute({
  method: "post",
  path: "/api/attendance/daily-registers/{registerId}/records",
  tags: TAG,
  operationId: "recordDailyAttendanceRegister",
  summary: "Record attendance in a daily register",
  description:
    "Records up to 50 students of the section in one call. An upsert: posting a student who is " +
    "already recorded replaces their mark (updated_count). Accepted while the register is open, " +
    "and after it was submitted on the register's own school-local day only; on a later day a " +
    "submitted register is refused with 409 ATTENDANCE_EDIT_WINDOW_CLOSED and the change is a " +
    "correction (PATCH /api/attendance/records/{recordId}, by the attendance office or a school " +
    "admin). A homeroom teacher may write only on the register's own day (409 " +
    "ATTENDANCE_EDIT_WINDOW_CLOSED otherwise). Refused on a day that is not a school day (422 " +
    "ATTENDANCE_NOT_SCHOOL_DAY), when the section's grade is not in daily mode that day (409 " +
    "ATTENDANCE_MODE_MISMATCH), and for a student outside the section (400 " +
    "ATTENDANCE_STUDENT_NOT_IN_SECTION).",
  security: [{ bearerAuth: [] }],
  request: {
    params: registerIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: dailyRegisterRecordsBodySchema } },
    },
  },
  responses: standardResponses(
    {
      200: {
        description: "No record was created (existing records may have been updated).",
        schema: dailyRegisterRecordsResponseSchema,
      },
      201: {
        description: "One or more records were created.",
        schema: dailyRegisterRecordsResponseSchema,
      },
    },
    [400, 401, 403, 404, 409, 422, 500],
  ),
});

const studentDaysRoute = createRoute({
  method: "get",
  path: "/api/attendance/students/{studentId}/days",
  tags: TAG,
  operationId: "listStudentAttendanceDays",
  summary: "One student's attendance per school day",
  description:
    "The student's attendance for each school day in the range (at most 366 days), newest " +
    "first, in either attendance mode: the daily register's mark, or the day folded from its " +
    "subject registers. Submitted and locked registers only. Row scope applies.",
  security: [{ bearerAuth: [] }],
  request: { params: studentIdParamSchema, query: studentAttendanceQuerySchema },
  responses: standardResponses(
    { 200: { description: "The student's days.", schema: studentAttendanceDaysSchema } },
    [400, 401, 403, 500],
  ),
});

export function dailyRegisterRoutes(
  database: Database,
  redis: RedisClient | null = null,
): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  // See attendance-session-routes.ts: without Redis attendance is recorded but raises no alerts.
  const notificationsQueue = redis
    ? new Queue(QUEUE_NAMES.NOTIFICATIONS, { connection: redis as never })
    : null;

  const read = requirePermission(PERMISSIONS.ATTENDANCE_RECORD_READ);
  const take = requirePermission(PERMISSIONS.ATTENDANCE_RECORD_CREATE);
  const manageSettings = requirePermission(PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS);

  // Settings: anyone who works with attendance reads them; school admins change them, on the web
  // like every other school setting.
  routes.use("/api/attendance/settings", onlyMethods(["GET"], read));
  routes.use("/api/attendance/settings", onlyMethods(["PUT"], requireChannel(AUTH_CHANNELS.WEB)));
  routes.use("/api/attendance/settings", onlyMethods(["PUT"], manageSettings));
  routes.use("/api/attendance/settings", auditAction("update", "school_settings"));
  routes.use("/api/attendance/calendar", read);
  routes.use("/api/attendance/daily-sections", read);
  routes.use("/api/attendance/sections/:sectionId/roster", read);
  routes.use("/api/attendance/students/:studentId/days", read);

  routes.use("/api/attendance/daily-registers", onlyMethods(["GET"], read));
  routes.use("/api/attendance/daily-registers", onlyMethods(["POST"], take));
  routes.use("/api/attendance/daily-registers", auditAction("insert", "attendance_sessions"));
  routes.use("/api/attendance/daily-registers/:registerId", onlyMethods(["GET"], read));
  routes.use("/api/attendance/daily-registers/:registerId", onlyMethods(["PATCH"], take));
  routes.use(
    "/api/attendance/daily-registers/:registerId",
    auditAction("update", "attendance_sessions"),
  );
  routes.use("/api/attendance/daily-registers/:registerId/records", onlyMethods(["GET"], read));
  routes.use("/api/attendance/daily-registers/:registerId/records", onlyMethods(["POST"], take));
  routes.use(
    "/api/attendance/daily-registers/:registerId/records",
    auditAction("insert", "attendance_records"),
  );

  routes.openapi(getSettingsRoute, async (c) => {
    const auth = requireAuth(c);
    const settings = await withTenantTx(database, tenantFrom(c), (tx) =>
      getAttendanceSettings(tx, auth.schoolId),
    );
    return c.json(
      { ...settings, saved_at: settings.saved_at ? settings.saved_at.toISOString() : null },
      200,
    );
  });

  routes.openapi(updateSettingsRoute, async (c) => {
    const auth = requireAuth(c);
    const body = c.req.valid("json");
    const settings = await withTenantTx(database, tenantFrom(c), (tx) =>
      updateAttendanceSettings(tx, auth.schoolId, body),
    );
    return c.json(
      { ...settings, saved_at: settings.saved_at ? settings.saved_at.toISOString() : null },
      200,
    );
  });

  routes.openapi(calendarRoute, async (c) => {
    const { start_date, end_date } = c.req.valid("query");
    const days = await withTenantTx(database, tenantFrom(c), (tx) =>
      listSchoolCalendar(tx, start_date, end_date),
    );
    return c.json({ days }, 200);
  });

  routes.openapi(dailySectionsRoute, async (c) => {
    const auth = requireAuth(c);
    const { date, all_modes } = c.req.valid("query");
    const result = await withTenantTx(database, tenantFrom(c), (tx) =>
      listDailySections(tx, auth.schoolId, date, all_modes === "true"),
    );
    return c.json(result, 200);
  });

  routes.openapi(sectionRosterRoute, async (c) => {
    const auth = requireAuth(c);
    const { sectionId } = c.req.valid("param");
    const students = await withTenantTx(database, tenantFrom(c), (tx) =>
      listSectionRoster(tx, auth.schoolId, sectionId),
    );
    if (!students) {
      throw new HTTPException(404, { message: "Section not found" });
    }
    return c.json({ section_id: sectionId, students }, 200);
  });

  routes.openapi(openRegisterRoute, async (c) => {
    const auth = requireAuth(c);
    const body = c.req.valid("json");
    const { register, created } = await withTenantTx(database, tenantFrom(c), (tx) =>
      openDailyRegister(tx, auth.schoolId, auth.userId, body),
    );
    return c.json(register, created ? 201 : 200);
  });

  routes.openapi(listRegistersRoute, async (c) => {
    const auth = requireAuth(c);
    const query = c.req.valid("query");
    const { rows, total } = await withTenantTx(database, tenantFrom(c), (tx) =>
      listDailyRegisters(tx, auth.schoolId, query),
    );
    return c.json({ registers: rows, total }, 200);
  });

  routes.openapi(getRegisterRoute, async (c) => {
    const auth = requireAuth(c);
    const { registerId } = c.req.valid("param");
    const register = await withTenantTx(database, tenantFrom(c), (tx) =>
      getDailyRegister(tx, auth.schoolId, registerId),
    );
    if (!register) {
      throw new HTTPException(404, { message: "Daily register not found" });
    }
    return c.json(register, 200);
  });

  routes.openapi(updateRegisterRoute, async (c) => {
    const auth = requireAuth(c);
    const { registerId } = c.req.valid("param");
    const body = c.req.valid("json");
    const register = await withTenantTx(database, tenantFrom(c), (tx) =>
      updateDailyRegisterStatus(tx, auth.schoolId, registerId, body),
    );
    return c.json(register, 200);
  });

  routes.openapi(listRegisterRecordsRoute, async (c) => {
    const auth = requireAuth(c);
    const { registerId } = c.req.valid("param");
    const records = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const register = await getDailyRegister(tx, auth.schoolId, registerId);
      return register ? listSessionRecords(tx, auth.schoolId, registerId) : null;
    });
    if (!records) {
      throw new HTTPException(404, { message: "Daily register not found" });
    }
    return c.json({ attendance_session_id: registerId, records }, 200);
  });

  routes.openapi(recordRegisterRoute, async (c) => {
    const auth = requireAuth(c);
    const { registerId } = c.req.valid("param");
    const body = c.req.valid("json");
    const result = await withTenantTx(database, tenantFrom(c), (tx) =>
      recordDailyRegister(tx, auth.schoolId, auth.userId, registerId, body.records),
    );

    // ST-110, as for a class register: enqueued after commit (see attendance-session-routes.ts).
    await enqueueAttendanceAlerts(notificationsQueue, c, {
      schoolId: auth.schoolId,
      attendanceSessionId: registerId,
      sessionDate: result.session_date,
      studentIds: result.records.filter((r) => r.status === "absent").map((r) => r.student_id),
    });

    return c.json(
      {
        attendance_session_id: registerId,
        records: result.records,
        created_count: result.created_count,
        updated_count: result.updated_count,
        total_count: result.records.length,
      },
      result.created_count > 0 ? 201 : 200,
    );
  });

  routes.openapi(studentDaysRoute, async (c) => {
    const { studentId } = c.req.valid("param");
    const { start_date, end_date } = c.req.valid("query");
    const days = await withTenantTx(database, tenantFrom(c), (tx) =>
      listStudentAttendanceDays(tx, studentId, start_date, end_date),
    );
    return c.json({ student_id: studentId, days }, 200);
  });

  return routes;
}
