import { LEGAL_DOCUMENT_VERSIONS } from "../../../../packages/constants/src/legal";
import { isPlatformRole } from "../../../../packages/constants/src/roles";

import type { Role } from "../../../../packages/constants/src/roles";
import type { Sql, TransactionSql } from "postgres";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function asAdmin<T>(sql: Sql, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  let result: T | undefined;
  await sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    result = await fn(tx);
  });
  return result as T;
}

// ---------------------------------------------------------------------------
// School (global table — requires studafy_admin)
// ---------------------------------------------------------------------------

export interface SchoolRecord {
  id: string;
  slug: string;
}

export async function createSchool(
  sql: Sql,
  overrides?: { slug?: string; name?: string },
): Promise<SchoolRecord> {
  const slug = overrides?.slug ?? `test-${crypto.randomUUID().slice(0, 8)}`;
  const name = overrides?.name ?? `Test School ${slug}`;

  return asAdmin(sql, async (tx) => {
    const [reference] = await tx<{ country: string; currency: string }[]>`
      SELECT
        (SELECT id FROM app.countries WHERE alpha2_code = 'US') AS country,
        (SELECT id FROM app.currencies WHERE code = 'USD') AS currency
    `;

    const email = `${slug}@admin.local`;
    const normalizedEmail = email.toLowerCase().trim();
    const [school] = await tx<{ id: string; slug: string }[]>`
      INSERT INTO app.schools (slug, name, email, normalized_email, country_id, default_currency_id)
      VALUES (${slug}, ${name}, ${email}, ${normalizedEmail}, ${reference!.country}, ${reference!.currency})
      RETURNING id, slug
    `;

    return school!;
  });
}

/**
 * Flag a school as a platform tenant, the only kind allowed to hold SUPER_ADMIN or SUPPORT_AGENT
 * (000185). Idempotent. assignRole calls it for a platform role, so fixtures that put platform staff
 * in a test school keep working.
 */
export async function registerPlatformSchool(sql: Sql, schoolId: string): Promise<void> {
  await asAdmin(sql, async (tx) => {
    await tx`UPDATE app.schools SET is_platform_tenant = true WHERE id = ${schoolId}::uuid`;
  });
}

// ---------------------------------------------------------------------------
// User + Role
// ---------------------------------------------------------------------------

export interface UserRecord {
  id: string;
  email: string;
  normalizedEmail: string;
}

export async function createUser(
  sql: Sql,
  schoolId: string,
  overrides?: {
    email?: string;
    displayName?: string;
    status?: string;
    /**
     * Whether the user has accepted the current Terms of Service and Privacy Policy (000188).
     * Default true: a real session for a user who has not accepted is refused almost everything
     * (legalAcceptanceGuard), which only the tests about that gate want.
     */
    legalAccepted?: boolean;
  },
): Promise<UserRecord> {
  const email = overrides?.email ?? `user-${crypto.randomUUID().slice(0, 8)}@test.local`;
  const normalizedEmail = email.toLowerCase().trim();

  return asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    await tx.unsafe("SET LOCAL ROLE studafy_app");

    const accepted = overrides?.legalAccepted ?? true;
    const [user] = await tx<{ id: string; email: string; normalized_email: string }[]>`
      INSERT INTO app.users (
        school_id, email, normalized_email, display_name, status,
        terms_version, privacy_version, legal_accepted_at
      )
      VALUES (
        ${schoolId},
        ${email},
        ${normalizedEmail},
        ${overrides?.displayName ?? null},
        ${(overrides?.status as "active" | "invited" | "suspended" | "archived") ?? "active"},
        ${accepted ? LEGAL_DOCUMENT_VERSIONS.terms : null},
        ${accepted ? LEGAL_DOCUMENT_VERSIONS.privacy : null},
        ${accepted ? new Date() : null}
      )
      RETURNING id, email, normalized_email
    `;

    return { id: user!.id, email: user!.email, normalizedEmail: user!.normalized_email };
  });
}

export async function assignRole(
  sql: Sql,
  schoolId: string,
  userId: string,
  role: Role,
): Promise<void> {
  if (isPlatformRole(role)) await registerPlatformSchool(sql, schoolId);
  await asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    await tx.unsafe("SET LOCAL ROLE studafy_app");

    await tx`
      INSERT INTO app.user_roles (school_id, user_id, role)
      VALUES (${schoolId}, ${userId}, ${role}::app.user_role)
    `;
  });
}

// ---------------------------------------------------------------------------
// Student
// ---------------------------------------------------------------------------

export interface StudentRecord {
  id: string;
  userId: string;
  admissionNumber: string;
}

export async function createStudent(
  sql: Sql,
  schoolId: string,
  overrides?: { email?: string; firstName?: string; lastName?: string; admissionNumber?: string },
): Promise<StudentRecord> {
  const user = await createUser(sql, schoolId, {
    email: overrides?.email,
    displayName: overrides?.firstName
      ? `${overrides.firstName} ${overrides.lastName ?? "Student"}`
      : undefined,
  });

  const admissionNumber =
    overrides?.admissionNumber ?? `ADM-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
  const firstName = overrides?.firstName ?? "Test";
  const lastName = overrides?.lastName ?? "Student";

  return asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    // ST-085: this table carries a restrictive role_scope_visibility SELECT policy, which PostgreSQL
    // also applies to INSERT ... RETURNING. Seed as studafy_admin (still bound by tenant_isolation) so
    // the fixture write is not filtered by a per-user read scope it has no authenticated user for.

    const [student] = await tx<{ id: string; admission_number: string }[]>`
      INSERT INTO app.students (school_id, user_id, admission_number, first_name, last_name, status)
      VALUES (${schoolId}, ${user.id}, ${admissionNumber}, ${firstName}, ${lastName}, 'enrolled')
      RETURNING id, admission_number
    `;

    return { id: student!.id, userId: user.id, admissionNumber: student!.admission_number };
  });
}

// ---------------------------------------------------------------------------
// Teacher
// ---------------------------------------------------------------------------

export interface TeacherRecord {
  id: string;
  userId: string;
  employeeNumber: string;
}

export async function createTeacher(
  sql: Sql,
  schoolId: string,
  overrides?: { email?: string; employeeNumber?: string },
): Promise<TeacherRecord> {
  const user = await createUser(sql, schoolId, { email: overrides?.email });
  const employeeNumber =
    overrides?.employeeNumber ?? `EMP-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

  return asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    await tx.unsafe("SET LOCAL ROLE studafy_app");

    const [teacher] = await tx<{ id: string; employee_number: string }[]>`
      INSERT INTO app.teachers (school_id, user_id, employee_number, employment_status)
      VALUES (${schoolId}, ${user.id}, ${employeeNumber}, 'active')
      RETURNING id, employee_number
    `;

    return { id: teacher!.id, userId: user.id, employeeNumber: teacher!.employee_number };
  });
}

// ---------------------------------------------------------------------------
// Attendance calendar (000280)
// ---------------------------------------------------------------------------

export interface AttendanceCalendarOverrides {
  /** ISO weekdays, 1=Mon..7=Sun. */
  schoolDays: number[];
  mode?: "per_subject" | "daily";
  /** First date these settings govern; '-infinity' (the default) means always. */
  effectiveFrom?: string;
  /**
   * Mark the settings as saved long ago, which is what turns the school days on: a school that
   * never saved them has every day open (000280).
   */
  saved?: boolean;
}

/**
 * Puts the school on the given attendance mode and school days from `effectiveFrom`, written
 * straight into app.attendance_settings_history so a test need not wait for the "from the next
 * day" rule the settings endpoint applies. Creates the settings row first if the school has none.
 */
export async function setAttendanceCalendar(
  sql: Sql,
  schoolId: string,
  {
    schoolDays,
    mode = "per_subject",
    effectiveFrom = "-infinity",
    saved = false,
  }: AttendanceCalendarOverrides,
): Promise<void> {
  await asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    await tx`
      INSERT INTO app.school_settings (school_id) VALUES (${schoolId})
      ON CONFLICT (school_id) DO NOTHING
    `;
    if (saved) {
      await tx`
        UPDATE app.school_settings
        SET attendance_settings_saved_at =
              COALESCE(attendance_settings_saved_at, '2000-01-01T00:00:00Z'::timestamptz)
        WHERE school_id = ${schoolId}
      `;
    }
    await tx`
      INSERT INTO app.attendance_settings_history
        (school_id, effective_from, attendance_mode, school_days)
      VALUES (
        ${schoolId}, (${effectiveFrom}::text)::date, ${mode}::app.attendance_mode,
        ${schoolDays}::smallint[]
      )
      ON CONFLICT (school_id, effective_from) DO UPDATE
        SET attendance_mode = EXCLUDED.attendance_mode, school_days = EXCLUDED.school_days
    `;
  });
}

/**
 * Makes every day a school day, so a test that takes attendance "today" passes whatever weekday
 * it runs on (registers are refused on days that are not school days, 000280).
 */
export async function openEveryDay(sql: Sql, schoolId: string): Promise<void> {
  await setAttendanceCalendar(sql, schoolId, { schoolDays: [1, 2, 3, 4, 5, 6, 7] });
}

/**
 * Gives a grade level its own attendance mode (null: the school's) from `effectiveFrom`, written
 * straight into the history as setAttendanceCalendar does (the grade's saved column is left alone).
 */
export async function setGradeLevelAttendanceMode(
  sql: Sql,
  schoolId: string,
  gradeLevelId: string,
  mode: "per_subject" | "daily" | null,
  effectiveFrom = "-infinity",
): Promise<void> {
  await asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    await tx`
      INSERT INTO app.grade_level_attendance_mode_history
        (school_id, grade_level_id, effective_from, attendance_mode)
      VALUES (${schoolId}, ${gradeLevelId}, (${effectiveFrom}::text)::date,
              ${mode}::app.attendance_mode)
      ON CONFLICT (grade_level_id, effective_from) DO UPDATE
        SET attendance_mode = EXCLUDED.attendance_mode
    `;
  });
}

// ---------------------------------------------------------------------------
// Academic structure
// ---------------------------------------------------------------------------

export interface AcademicYearRecord {
  id: string;
  code: string;
}

export async function createAcademicYear(
  sql: Sql,
  schoolId: string,
  overrides?: { code?: string; startsOn?: string; endsOn?: string },
): Promise<AcademicYearRecord> {
  const code = overrides?.code ?? `AY-${new Date().getFullYear()}`;

  return asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    await tx.unsafe("SET LOCAL ROLE studafy_app");

    const [year] = await tx<{ id: string; code: string }[]>`
      INSERT INTO app.academic_years (school_id, code, name, starts_on, ends_on, status)
      VALUES (
        ${schoolId},
        ${code},
        ${`Academic Year ${code}`},
        ${overrides?.startsOn ?? `${new Date().getFullYear()}-01-01`}::date,
        ${overrides?.endsOn ?? `${new Date().getFullYear()}-12-31`}::date,
        'active'
      )
      RETURNING id, code
    `;

    return year!;
  });
}

export interface TermRecord {
  id: string;
  code: string;
}

export async function createTerm(
  sql: Sql,
  schoolId: string,
  academicYearId: string,
  overrides?: { code?: string; sequenceNumber?: number },
): Promise<TermRecord> {
  const code = overrides?.code ?? `TERM-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

  return asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    await tx.unsafe("SET LOCAL ROLE studafy_app");

    const [term] = await tx<{ id: string; code: string }[]>`
      INSERT INTO app.terms
        (school_id, academic_year_id, code, name, sequence_number, starts_on, ends_on, status)
      VALUES (
        ${schoolId},
        ${academicYearId},
        ${code},
        ${`Term ${code}`},
        ${overrides?.sequenceNumber ?? 1}::smallint,
        ${`${new Date().getFullYear()}-01-01`}::date,
        ${`${new Date().getFullYear()}-06-30`}::date,
        'active'
      )
      RETURNING id, code
    `;

    return term!;
  });
}

export interface SubjectRecord {
  id: string;
  code: string;
}

export async function createSubject(
  sql: Sql,
  schoolId: string,
  overrides?: { code?: string; name?: string },
): Promise<SubjectRecord> {
  const code = overrides?.code ?? `SUB-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

  return asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    // ST-085: role_scope_visibility (a restrictive SELECT policy) also gates INSERT ... RETURNING, so
    // seed this scoped table as studafy_admin. See createStudent for the full rationale.

    const [subject] = await tx<{ id: string; code: string }[]>`
      INSERT INTO app.subjects (school_id, code, name, status)
      VALUES (${schoolId}, ${code}, ${overrides?.name ?? `Subject ${code}`}, 'active')
      RETURNING id, code
    `;

    return subject!;
  });
}

export interface CourseRecord {
  id: string;
  code: string;
  creditHours: number;
}

export async function createCourse(
  sql: Sql,
  schoolId: string,
  subjectId: string,
  overrides?: { code?: string; name?: string; creditHours?: number },
): Promise<CourseRecord> {
  const code = overrides?.code ?? `CRS-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

  return asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    // ST-085: role_scope_visibility (a restrictive SELECT policy) also gates INSERT ... RETURNING, so
    // seed this scoped table as studafy_admin. See createStudent for the full rationale.

    const [course] = await tx<{ id: string; code: string; creditHours: string }[]>`
      INSERT INTO app.courses (school_id, subject_id, code, name, credit_hours, status)
      VALUES (
        ${schoolId},
        ${subjectId},
        ${code},
        ${overrides?.name ?? `Course ${code}`},
        ${overrides?.creditHours ?? 1},
        'active'
      )
      RETURNING id, code, credit_hours AS "creditHours"
    `;

    return { ...course!, creditHours: Number(course!.creditHours) };
  });
}

export interface RoomRecord {
  id: string;
  code: string;
}

export async function createRoom(
  sql: Sql,
  schoolId: string,
  overrides?: { code?: string; capacity?: number },
): Promise<RoomRecord> {
  const code = overrides?.code ?? `RM-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

  return asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    await tx.unsafe("SET LOCAL ROLE studafy_app");

    const [room] = await tx<{ id: string; code: string }[]>`
      INSERT INTO app.rooms (school_id, code, name, room_type, capacity, building)
      VALUES (${schoolId}, ${code}, ${`Room ${code}`}, 'physical', ${overrides?.capacity ?? 30}, 'Main Building')
      RETURNING id, code
    `;

    return room!;
  });
}

export interface ClassRecord {
  id: string;
  code: string;
}

export async function createClass(
  sql: Sql,
  schoolId: string,
  overrides: {
    courseId: string;
    academicYearId: string;
    termId: string;
    leadTeacherId: string;
    roomId: string;
    code?: string;
  },
): Promise<ClassRecord> {
  const code = overrides.code ?? `CLS-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

  return asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    // ST-085: role_scope_visibility (a restrictive SELECT policy) also gates INSERT ... RETURNING, so
    // seed this scoped table as studafy_admin. See createStudent for the full rationale.

    const [cls] = await tx<{ id: string; code: string }[]>`
      INSERT INTO app.classes
        (school_id, course_id, academic_year_id, term_id, lead_teacher_id, room_id, code, capacity, status)
      VALUES (
        ${schoolId},
        ${overrides.courseId},
        ${overrides.academicYearId},
        ${overrides.termId},
        ${overrides.leadTeacherId},
        ${overrides.roomId},
        ${code},
        32,
        'active'
      )
      RETURNING id, code
    `;

    return cls!;
  });
}

export async function createEnrollment(
  sql: Sql,
  schoolId: string,
  classId: string,
  studentId: string,
): Promise<void> {
  await asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    await tx.unsafe("SET LOCAL ROLE studafy_app");

    await tx`
      INSERT INTO app.enrollments (school_id, class_id, student_id)
      VALUES (${schoolId}, ${classId}, ${studentId})
    `;
  });
}

// ---------------------------------------------------------------------------
// Material
// ---------------------------------------------------------------------------

export interface MaterialRecord {
  id: string;
  title: string;
}

export async function createMaterial(
  sql: Sql,
  schoolId: string,
  overrides: {
    classId: string;
    uploadedByUserId: string;
    title?: string;
    storageKey?: string;
  },
): Promise<MaterialRecord> {
  const title = overrides.title ?? `Material ${crypto.randomUUID().slice(0, 6)}`;
  const storageKey =
    overrides.storageKey ?? `permanent/${schoolId}/test/${crypto.randomUUID().slice(0, 8)}`;

  return asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    // ST-085: role_scope_visibility (a restrictive SELECT policy) also gates INSERT ... RETURNING, so
    // seed this scoped table as studafy_admin. See createStudent for the full rationale.

    const [material] = await tx<{ id: string; title: string }[]>`
      INSERT INTO app.materials
        (school_id, class_id, uploaded_by_user_id, last_edited_by_user_id, title,
         storage_key, original_file_name, mime_type, size_bytes)
      VALUES (
        ${schoolId},
        ${overrides.classId},
        ${overrides.uploadedByUserId},
        ${overrides.uploadedByUserId},
        ${title},
        ${storageKey},
        'test.pdf',
        'application/pdf',
        1024
      )
      RETURNING id, title
    `;

    return material!;
  });
}

// ---------------------------------------------------------------------------
// Compound: full tenant with all 7 roles
// ---------------------------------------------------------------------------

export interface TenantUser {
  id: string;
  email: string;
  normalizedEmail: string;
}

export interface TenantFixture {
  schoolId: string;
  schoolSlug: string;
  users: Record<Role, TenantUser>;
  students: StudentRecord[];
  teachers: TeacherRecord[];
  academicYear: AcademicYearRecord;
  term: TermRecord;
  subject: SubjectRecord;
  course: CourseRecord;
  room: RoomRecord;
  cls: ClassRecord;
}

export async function createFullTenant(sql: Sql): Promise<TenantFixture> {
  const roles: Role[] = [
    "SUPER_ADMIN",
    "ORG_ADMIN",
    "INSTRUCTOR",
    "STUDENT",
    "PARENT",
    "GUEST",
    "SUPPORT_AGENT",
  ];

  const school = await createSchool(sql);
  const users: Partial<Record<Role, TenantUser>> = {};

  for (const role of roles) {
    const suffix = role.toLowerCase().replace(/_/g, "-");
    const user = await createUser(sql, school.id, {
      email: `${suffix}@test-${school.slug}.local`,
      displayName: `${role} User`,
    });
    await assignRole(sql, school.id, user.id, role);
    users[role] = user;
  }

  const student = await createStudent(sql, school.id, {
    email: `student@primary.test-${school.slug}.local`,
    firstName: "Primary",
    lastName: "TestStudent",
  });
  const teacher = await createTeacher(sql, school.id, {
    email: `teacher@primary.test-${school.slug}.local`,
  });

  const academicYear = await createAcademicYear(sql, school.id, {
    code: `AY-${school.slug}`,
  });
  const term = await createTerm(sql, school.id, academicYear.id, {
    code: `T1-${school.slug}`,
  });
  const subject = await createSubject(sql, school.id, { code: `SUBJ-${school.slug}` });
  const course = await createCourse(sql, school.id, subject.id, { code: `CRS-${school.slug}` });
  const room = await createRoom(sql, school.id, { code: `RM-${school.slug}` });
  const cls = await createClass(sql, school.id, {
    courseId: course.id,
    academicYearId: academicYear.id,
    termId: term.id,
    leadTeacherId: teacher.id,
    roomId: room.id,
    code: `CLS-${school.slug}`,
  });

  await createEnrollment(sql, school.id, cls.id, student.id);

  return {
    schoolId: school.id,
    schoolSlug: school.slug,
    users: users as Record<Role, TenantUser>,
    students: [student],
    teachers: [teacher],
    academicYear,
    term,
    subject,
    course,
    room,
    cls,
  };
}

// ---------------------------------------------------------------------------
// Discipline incident
// ---------------------------------------------------------------------------

export interface DisciplineIncidentRecord {
  id: string;
  studentId: string;
  reporterUserId: string;
}

export async function createDisciplineIncident(
  sql: Sql,
  schoolId: string,
  overrides: {
    studentId: string;
    reporterUserId: string;
    classId?: string;
    incidentType?: string;
    severity?: string;
    title?: string;
    incidentAt?: string;
  },
): Promise<DisciplineIncidentRecord> {
  return asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    await tx.unsafe("SET LOCAL ROLE studafy_app");

    const [incident] = await tx<{ id: string }[]>`
      INSERT INTO app.discipline_incidents
        (school_id, student_id, class_id, reporter_user_id,
         incident_type, severity, title, incident_at)
      VALUES (
        ${schoolId}::uuid,
        ${overrides.studentId}::uuid,
        ${overrides.classId ?? null}::uuid,
        ${overrides.reporterUserId}::uuid,
        ${overrides.incidentType ?? "behavioral"}::app.discipline_incident_type,
        ${overrides.severity ?? "minor"}::app.discipline_severity,
        ${overrides.title ?? "Test incident"},
        ${overrides.incidentAt ?? new Date().toISOString()}::timestamptz
      )
      RETURNING id
    `;

    return {
      id: incident!.id,
      studentId: overrides.studentId,
      reporterUserId: overrides.reporterUserId,
    };
  });
}

// ---------------------------------------------------------------------------
// Discipline action
// ---------------------------------------------------------------------------

export interface DisciplineActionRecord {
  id: string;
  incidentId: string;
}

export async function createDisciplineAction(
  sql: Sql,
  schoolId: string,
  overrides: {
    incidentId: string;
    actionByUserId: string;
    actionType?: string;
    description?: string;
  },
): Promise<DisciplineActionRecord> {
  return asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    await tx.unsafe("SET LOCAL ROLE studafy_app");

    const [action] = await tx<{ id: string }[]>`
      INSERT INTO app.discipline_actions
        (school_id, incident_id, action_type, action_by_user_id, description)
      VALUES (
        ${schoolId}::uuid,
        ${overrides.incidentId}::uuid,
        ${overrides.actionType ?? "verbal_warning"}::app.discipline_action_type,
        ${overrides.actionByUserId}::uuid,
        ${overrides.description ?? null}
      )
      RETURNING id
    `;

    return { id: action!.id, incidentId: overrides.incidentId };
  });
}

// ---------------------------------------------------------------------------
// Push device + refresh-token session (ST-071)
// ---------------------------------------------------------------------------

export interface UserDeviceRecord {
  id: string;
  fcmToken: string;
  platform: "ios" | "android" | "web";
}

export async function createUserDevice(
  sql: Sql,
  schoolId: string,
  userId: string,
  overrides?: { platform?: "ios" | "android" | "web"; fcmToken?: string },
): Promise<UserDeviceRecord> {
  const fcmToken = overrides?.fcmToken ?? `fcm-${crypto.randomUUID()}`;
  const platform = overrides?.platform ?? "web";

  return asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    const [device] = await tx<UserDeviceRecord[]>`
      INSERT INTO app.user_devices (school_id, user_id, fcm_token, platform)
      VALUES (${schoolId}, ${userId}, ${fcmToken}, ${platform}::app.device_platform)
      RETURNING id, fcm_token AS "fcmToken", platform
    `;
    return device!;
  });
}

export interface RefreshSessionRecord {
  /** The full `<school>.<user>.<secret>` string a client would present. */
  token: string;
  sessionId: string;
  familyId: string;
  /** The access-token id recorded on the row (ST-072). Null when the seed suppressed it. */
  accessJti: string | null;
}

export interface RefreshSessionOverrides {
  channel?: "web" | "mobile" | "api";
  deviceId?: string | null;
  familyId?: string;
  parentTokenId?: string | null;
  /**
   * When the session was established. Defaults to a day ago, not to now.
   *
   * This matters more than it looks. app.refresh_tokens carries
   * ck_refresh_tokens_expires_after_issued and ck_refresh_tokens_revoked_after_issued, so a row
   * whose issued_at defaults to CURRENT_TIMESTAMP cannot also carry a past expires_at or revoked_at
   * -- which is exactly what a test for an expired or already-revoked token needs. Backdating the
   * issuance by default leaves room to place every other timestamp on either side of it.
   */
  issuedAt?: Date;
  /** Defaults to 30 days out. Pass a past Date to build an already-expired token. */
  expiresAt?: Date;
  /** Set to pre-age a token into the consumed state, so presenting it is a reuse. */
  rotatedAt?: Date | null;
  revokedAt?: Date | null;
  userAgent?: string | null;
  ipAddress?: string | null;
  /**
   * The access-token id this session last minted (ST-072). Defaults to a fresh uuid.
   *
   * Pass null to seed a row from before migration 000030 — one whose access token was issued when
   * nothing recorded the jti. Revocation must still revoke such a session in Postgres while having
   * nothing to denylist, and that asymmetry is worth a test.
   */
  accessJti?: string | null;
  /** Defaults to 15 minutes out, matching the JWT_ACCESS_TTL_SECONDS default. Past dates are skipped by the denylist. */
  accessExpiresAt?: Date;
}

/**
 * Insert a refresh-token session directly, returning the presentable token.
 *
 * Deliberately not a call to `issueTokenPair`: the tests that need this one need states the service
 * will never produce on purpose -- already expired, already rotated, already revoked -- and the point
 * of those tests is what `rotateRefreshToken` does when it meets such a row. Building them through
 * the happy path would mean rotating a token several times to age it, which tests the thing under
 * test in order to set up the thing under test.
 *
 * Writes as studafy_admin because it must set rotated_at and revoked_at to arbitrary values and
 * bypass the per-user RLS fence that the production path satisfies with a real GUC.
 */
// ---------------------------------------------------------------------------
// Evaluation criteria template
// ---------------------------------------------------------------------------

export interface EvaluationCriteriaTemplateRecord {
  id: string;
  title: string;
}

export async function createEvaluationCriteriaTemplate(
  sql: Sql,
  schoolId: string,
  overrides?: { title?: string; maxScore?: number; sortOrder?: number },
): Promise<EvaluationCriteriaTemplateRecord> {
  const title = overrides?.title ?? `Criteria ${crypto.randomUUID().slice(0, 6)}`;

  return asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    await tx.unsafe("SET LOCAL ROLE studafy_app");

    const [template] = await tx<{ id: string }[]>`
      INSERT INTO app.evaluation_criteria_templates
        (school_id, title, max_score, sort_order)
      VALUES (
        ${schoolId}::uuid,
        ${title},
        ${overrides?.maxScore ?? 10}::numeric(5,2),
        ${overrides?.sortOrder ?? 0}::smallint
      )
      RETURNING id
    `;

    return { id: template!.id, title };
  });
}

// ---------------------------------------------------------------------------
// Teacher evaluation
// ---------------------------------------------------------------------------

export interface TeacherEvaluationRecord {
  id: string;
  teacherId: string;
  evaluatorUserId: string;
}

export async function createTeacherEvaluation(
  sql: Sql,
  schoolId: string,
  overrides: {
    teacherId: string;
    evaluatorUserId: string;
    evaluationType?: string;
    evaluatedAt?: string;
  },
): Promise<TeacherEvaluationRecord> {
  return asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    await tx.unsafe("SET LOCAL ROLE studafy_app");

    const [evaluation] = await tx<{ id: string }[]>`
      INSERT INTO app.teacher_evaluations
        (school_id, teacher_id, evaluator_user_id, evaluation_type, evaluated_at)
      VALUES (
        ${schoolId}::uuid,
        ${overrides.teacherId}::uuid,
        ${overrides.evaluatorUserId}::uuid,
        ${overrides.evaluationType ?? "formal_observation"}::app.evaluation_type,
        ${overrides.evaluatedAt ?? new Date().toISOString()}::timestamptz
      )
      RETURNING id
    `;

    return {
      id: evaluation!.id,
      teacherId: overrides.teacherId,
      evaluatorUserId: overrides.evaluatorUserId,
    };
  });
}

// ---------------------------------------------------------------------------
// Evaluation score
// ---------------------------------------------------------------------------

export interface EvaluationScoreRecord {
  id: string;
  evaluationId: string;
  criteriaTemplateId: string;
}

export async function createEvaluationScore(
  sql: Sql,
  schoolId: string,
  overrides: {
    evaluationId: string;
    criteriaTemplateId: string;
    score?: number;
  },
): Promise<EvaluationScoreRecord> {
  return asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    await tx.unsafe("SET LOCAL ROLE studafy_app");

    const [scoreRecord] = await tx<{ id: string }[]>`
      INSERT INTO app.evaluation_scores
        (school_id, evaluation_id, criteria_template_id, score)
      VALUES (
        ${schoolId}::uuid,
        ${overrides.evaluationId}::uuid,
        ${overrides.criteriaTemplateId}::uuid,
        ${overrides.score ?? 8}::numeric(5,2)
      )
      RETURNING id
    `;

    return {
      id: scoreRecord!.id,
      evaluationId: overrides.evaluationId,
      criteriaTemplateId: overrides.criteriaTemplateId,
    };
  });
}

export async function createRefreshSession(
  sql: Sql,
  schoolId: string,
  userId: string,
  overrides?: RefreshSessionOverrides,
): Promise<RefreshSessionRecord> {
  const { mintOpaqueToken } = await import("../../src/modules/auth/tokens/opaque-token");
  const minted = mintOpaqueToken(schoolId, userId);

  const familyId = overrides?.familyId ?? crypto.randomUUID();
  const issuedAt = overrides?.issuedAt ?? new Date(Date.now() - 24 * 60 * 60 * 1000);
  const expiresAt = overrides?.expiresAt ?? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const channel = overrides?.channel ?? "web";
  // `undefined` means "give me one"; an explicit null means "seed a pre-000030 row". The two are
  // distinguished with a property check rather than ??, which would collapse them.
  const accessJti: string | null =
    overrides !== undefined && "accessJti" in overrides
      ? (overrides.accessJti ?? null)
      : crypto.randomUUID();
  const accessExpiresAt =
    accessJti === null ? null : (overrides?.accessExpiresAt ?? new Date(Date.now() + 900 * 1000));

  return asAdmin(sql, async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;

    const [row] = await tx<{ id: string; family_id: string }[]>`
      INSERT INTO app.refresh_tokens (
        school_id, user_id, token_hash, family_id, parent_token_id,
        device_id, channel, user_agent, ip_address,
        issued_at, expires_at, rotated_at, revoked_at,
        access_jti, access_expires_at
      ) VALUES (
        ${schoolId}, ${userId}, ${minted.secretHash}, ${familyId},
        ${overrides?.parentTokenId ?? null},
        ${overrides?.deviceId ?? null},
        ${channel}::app.auth_channel,
        ${overrides?.userAgent ?? null},
        ${overrides?.ipAddress ?? null},
        ${issuedAt},
        ${expiresAt},
        ${overrides?.rotatedAt ?? null},
        ${overrides?.revokedAt ?? null},
        ${accessJti},
        ${accessExpiresAt}
      )
      RETURNING id, family_id
    `;

    return { token: minted.token, sessionId: row!.id, familyId: row!.family_id, accessJti };
  });
}
