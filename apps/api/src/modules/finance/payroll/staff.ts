/**
 * Who is on the school's payroll and what they are paid. A profile is a Studafy user holding a staff
 * role, or (000309) someone with no Studafy account at all: a bus driver, cleaner, guard or nanny,
 * named by the profile itself. Runs pay both alike; someone with no account never sees a payslip in
 * the app, so finance prints theirs. Their salary is a series of versions, each effective from a date. A run uses the version in
 * effect on the last day it pays, and copies what it paid onto the payslip, so a later version never
 * changes an old payslip.
 *
 * Audit rows name what changed (bank details, an employee number, a new salary's effective date),
 * never salary amounts or an IBAN: the audit log is read by more roles than payroll is.
 */

import { ERROR_CODES, SCHOOL_STAFF_ROLES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { schoolToday } from "../../../lib/school-today";
import { emitAuditLog } from "../../../middleware/auditEmitter";

import { payrollCurrency } from "./settings";

import type { AllowanceCode, SalaryInput } from "./calculate";
import type { TransactionSql } from "postgres";

export interface SalaryComponentView {
  code: string;
  label: string | null;
  amount_minor: number | null;
  percent: string | null;
}

export interface SalaryVersionView {
  id: string;
  profile_id: string;
  effective_from: string;
  currency: string;
  currency_minor_unit: number;
  basic_minor: number;
  income_tax_minor: number;
  allowances: SalaryComponentView[];
  deductions: SalaryComponentView[];
  created_at: string;
}

export interface StaffProfileView {
  id: string;
  /** NULL for someone with no Studafy account (000309). */
  user_id: string | null;
  has_account: boolean;
  staff_name: string;
  /** The account's email, or the contact email of someone with no account. */
  email: string | null;
  full_name: string | null;
  full_name_ar: string | null;
  national_id: string | null;
  job_title: string | null;
  phone: string | null;
  employee_number: string;
  nationality: string | null;
  bank_name: string | null;
  iban: string | null;
  start_date: string;
  end_date: string | null;
  is_active: boolean;
  current_salary: SalaryVersionView | null;
}

export interface StaffProfileDetail extends StaffProfileView {
  salary_history: SalaryVersionView[];
}

export interface SalaryComponentBody {
  code?: AllowanceCode;
  label?: string | null;
  amount_minor?: number | null;
  percent?: number | string | null;
}

export interface SalaryBody {
  effective_from?: string;
  basic_minor: number;
  income_tax_minor?: number;
  allowances?: SalaryComponentBody[];
  deductions?: SalaryComponentBody[];
}

/** Details of the person; the names only for someone with no account. */
export interface PersonFields {
  full_name?: string | null;
  full_name_ar?: string | null;
  national_id?: string | null;
  job_title?: string | null;
  phone?: string | null;
  contact_email?: string | null;
}

export interface CreateProfileBody extends PersonFields {
  /** A staff user; omitted for someone with no Studafy account, who is named by full_name(_ar). */
  user_id?: string | null;
  employee_number: string;
  nationality?: string | null;
  bank_name?: string | null;
  iban?: string | null;
  start_date: string;
  end_date?: string | null;
  salary: SalaryBody;
}

export type UpdateProfileBody = Partial<
  Pick<
    CreateProfileBody,
    "employee_number" | "nationality" | "bank_name" | "iban" | "start_date" | "end_date"
  > &
    PersonFields & { is_active: boolean }
>;

export interface StaffCandidate {
  user_id: string;
  staff_name: string;
  email: string | null;
  roles: string[];
}

/** Upper case, no spaces; checked with the ISO 13616 mod-97 check digits. */
export function normalizeIban(value: string): string {
  const iban = value.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(iban)) {
    throw new CodedHttpException(400, ERROR_CODES.VALIDATION_FAILED, "Not a valid IBAN");
  }
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const character of rearranged) {
    const digits = /[A-Z]/.test(character) ? String(character.charCodeAt(0) - 55) : character;
    for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  if (remainder !== 1) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "The IBAN's check digits are wrong; check it for a typing mistake",
    );
  }
  return iban;
}

function profileNotFound(): CodedHttpException {
  return new CodedHttpException(
    404,
    ERROR_CODES.PAYROLL_PROFILE_NOT_FOUND,
    "Salary profile not found",
  );
}

interface VersionRow {
  id: string;
  profile_id: string;
  effective_from: string;
  currency: string;
  currency_minor_unit: number;
  basic_minor: string;
  income_tax_minor: string;
  created_at: Date;
}

interface ComponentRow {
  version_id: string;
  kind: "allowance" | "deduction";
  code: string;
  label: string | null;
  amount_minor: string | null;
  percent: string | null;
}

function percentText(value: string | null): string | null {
  if (value === null) return null;
  return value.includes(".") ? value.replace(/\.?0+$/, "") : value;
}

async function loadVersions(
  tx: TransactionSql,
  schoolId: string,
  where: { profileIds?: string[]; versionIds?: string[] },
): Promise<SalaryVersionView[]> {
  const filter = where.versionIds
    ? tx`v.id = ANY(${where.versionIds}::uuid[])`
    : tx`v.profile_id = ANY(${where.profileIds ?? []}::uuid[])`;
  const versions = await tx<VersionRow[]>`
    SELECT v.id, v.profile_id, v.effective_from::text AS effective_from, c.code AS currency,
           c.minor_unit AS currency_minor_unit, v.basic_minor::text AS basic_minor,
           v.income_tax_minor::text AS income_tax_minor, v.created_at
    FROM app.payroll_salary_versions AS v
    JOIN app.currencies AS c ON c.id = v.currency_id
    WHERE v.school_id = ${schoolId}::uuid AND ${filter}
    ORDER BY v.effective_from DESC
  `;
  if (versions.length === 0) return [];
  const components = await tx<ComponentRow[]>`
    SELECT version_id, kind, code, label, amount_minor::text AS amount_minor,
           percent::text AS percent
    FROM app.payroll_salary_components
    WHERE school_id = ${schoolId}::uuid AND version_id = ANY(${versions.map((v) => v.id)}::uuid[])
    ORDER BY sort_order
  `;
  return versions.map((version) => {
    const own = components.filter((component) => component.version_id === version.id);
    const view = (component: ComponentRow): SalaryComponentView => ({
      code: component.code,
      label: component.label,
      amount_minor: component.amount_minor === null ? null : Number(component.amount_minor),
      percent: percentText(component.percent),
    });
    return {
      id: version.id,
      profile_id: version.profile_id,
      effective_from: version.effective_from,
      currency: version.currency,
      currency_minor_unit: version.currency_minor_unit,
      basic_minor: Number(version.basic_minor),
      income_tax_minor: Number(version.income_tax_minor),
      allowances: own.filter((c) => c.kind === "allowance").map(view),
      deductions: own.filter((c) => c.kind === "deduction").map(view),
      created_at: version.created_at.toISOString(),
    };
  });
}

/** A stored salary version in the shape the calculation takes. */
export function salaryInputOf(version: SalaryVersionView): SalaryInput {
  const component = (kind: "allowance" | "deduction") => (item: SalaryComponentView) => ({
    kind,
    code: item.code,
    label: item.label,
    amountMinor: item.amount_minor === null ? null : BigInt(item.amount_minor),
    percent: item.percent,
  });
  return {
    basicMinor: BigInt(version.basic_minor),
    incomeTaxMinor: BigInt(version.income_tax_minor),
    components: [
      ...version.allowances.map(component("allowance")),
      ...version.deductions.map(component("deduction")),
    ],
  };
}

/** Salary versions by id, for recomputing run lines from the version each one used. */
export async function loadVersionsById(
  tx: TransactionSql,
  schoolId: string,
  versionIds: string[],
): Promise<Map<string, SalaryVersionView>> {
  const versions = await loadVersions(tx, schoolId, { versionIds });
  return new Map(versions.map((version) => [version.id, version]));
}

/** For each profile, the version in effect on `onDate` (the latest effective on or before it). */
export async function versionsInEffect(
  tx: TransactionSql,
  schoolId: string,
  profileIds: string[],
  onDate: string,
): Promise<Map<string, SalaryVersionView>> {
  const versions = await loadVersions(tx, schoolId, { profileIds });
  const result = new Map<string, SalaryVersionView>();
  // Newest first: the first one on or before the date wins.
  for (const version of versions) {
    if (version.effective_from > onDate || result.has(version.profile_id)) continue;
    result.set(version.profile_id, version);
  }
  return result;
}

/**
 * A profile's name: its account's display name (or email), else the name finance gave someone with
 * no account, English first. `p` is the profile and `u` its user, LEFT JOINed.
 */
const STAFF_NAME_SQL = `coalesce(nullif(u.display_name, ''), u.email, p.full_name, p.full_name_ar)`;

/** The user a profile belongs to, if any: LEFT JOIN, since someone with no account has none. */
const PROFILE_USER_JOIN = `LEFT JOIN app.users AS u ON u.id = p.user_id AND u.school_id = p.school_id`;

/** STAFF_NAME_SQL as a fragment, for runs.ts. */
export function staffNameSql(tx: TransactionSql) {
  return tx.unsafe(STAFF_NAME_SQL);
}

/** PROFILE_USER_JOIN as a fragment, for runs.ts. */
export function profileUserJoin(tx: TransactionSql) {
  return tx.unsafe(PROFILE_USER_JOIN);
}

const PROFILE_COLUMNS = `
  p.id, p.user_id, p.user_id IS NOT NULL AS has_account, ${STAFF_NAME_SQL} AS staff_name,
  coalesce(u.email, p.contact_email) AS email, p.full_name, p.full_name_ar, p.national_id,
  p.job_title, p.phone, p.employee_number, p.nationality, p.bank_name, p.iban,
  p.start_date::text AS start_date, p.end_date::text AS end_date, p.is_active
`;

type ProfileRow = Omit<StaffProfileView, "current_salary">;

export async function listStaffProfiles(
  tx: TransactionSql,
  schoolId: string,
  options: { includeInactive: boolean },
): Promise<StaffProfileView[]> {
  const inactive = options.includeInactive ? tx`` : tx` AND p.is_active`;
  const rows = await tx<ProfileRow[]>`
    SELECT ${tx.unsafe(PROFILE_COLUMNS)}
    FROM app.payroll_staff_profiles AS p
    ${tx.unsafe(PROFILE_USER_JOIN)}
    WHERE p.school_id = ${schoolId}::uuid ${inactive}
    ORDER BY p.employee_number
  `;
  const current = await versionsInEffect(
    tx,
    schoolId,
    rows.map((row) => row.id),
    await schoolToday(tx),
  );
  // Someone whose first salary starts later still shows it.
  const upcoming = await versionsInEffect(
    tx,
    schoolId,
    rows.filter((row) => !current.has(row.id)).map((row) => row.id),
    "9999-12-31",
  );
  return rows.map((row) => ({
    ...row,
    current_salary: current.get(row.id) ?? upcoming.get(row.id) ?? null,
  }));
}

export async function getStaffProfile(
  tx: TransactionSql,
  schoolId: string,
  profileId: string,
): Promise<StaffProfileDetail> {
  const [row] = await tx<ProfileRow[]>`
    SELECT ${tx.unsafe(PROFILE_COLUMNS)}
    FROM app.payroll_staff_profiles AS p
    ${tx.unsafe(PROFILE_USER_JOIN)}
    WHERE p.school_id = ${schoolId}::uuid AND p.id = ${profileId}::uuid
  `;
  if (!row) throw profileNotFound();
  const history = await loadVersions(tx, schoolId, { profileIds: [row.id] });
  const today = await schoolToday(tx);
  return {
    ...row,
    current_salary:
      history.find((version) => version.effective_from <= today) ?? history.at(-1) ?? null,
    salary_history: history,
  };
}

/** Staff users not yet on payroll: anyone holding a school staff role, active or invited. */
export async function listPayrollCandidates(
  tx: TransactionSql,
  schoolId: string,
): Promise<StaffCandidate[]> {
  return tx<StaffCandidate[]>`
    SELECT u.id AS user_id, coalesce(nullif(u.display_name, ''), u.email) AS staff_name, u.email,
           array_agg(DISTINCT ur.role::text ORDER BY ur.role::text) AS roles
    FROM app.users AS u
    JOIN app.user_roles AS ur ON ur.user_id = u.id AND ur.school_id = u.school_id
    WHERE u.school_id = ${schoolId}::uuid
      AND ur.role::text = ANY(${[...SCHOOL_STAFF_ROLES]}::text[])
      AND u.status <> 'archived'
      AND NOT EXISTS (
        SELECT 1 FROM app.payroll_staff_profiles AS p
        WHERE p.school_id = u.school_id AND p.user_id = u.id
      )
    GROUP BY u.id
    ORDER BY 2
  `;
}

function conflictOnDuplicate(error: unknown): never {
  const pg = error as { code?: string; constraint_name?: string };
  if (pg.code === "23505") {
    const message =
      pg.constraint_name === "uq_payroll_staff_profiles_employee_number"
        ? "Another member of staff already has this employee number"
        : pg.constraint_name === "uq_payroll_staff_profiles_user"
          ? "This member of staff already has a salary profile"
          : pg.constraint_name === "uq_payroll_staff_profiles_national_id"
            ? "Someone on payroll already has this national ID number"
            : pg.constraint_name === "uq_payroll_salary_versions_effective"
              ? "There is already a salary change effective on this date"
              : "Already exists";
    throw new CodedHttpException(409, ERROR_CODES.CONFLICT_STATE_MISMATCH, message);
  }
  throw error;
}

function cleanText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

async function insertVersion(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  profileId: string,
  salary: SalaryBody,
  effectiveFrom: string,
): Promise<string> {
  const currency = await payrollCurrency(tx, schoolId);
  const components = [
    ...(salary.allowances ?? []).map((item) => ({
      kind: "allowance" as const,
      code: item.code ?? "other",
      item,
    })),
    ...(salary.deductions ?? []).map((item) => ({
      kind: "deduction" as const,
      code: "other",
      item,
    })),
  ];
  for (const { item } of components) {
    const hasAmount = item.amount_minor !== undefined && item.amount_minor !== null;
    const hasPercent = item.percent !== undefined && item.percent !== null;
    if (hasAmount === hasPercent) {
      throw new CodedHttpException(
        400,
        ERROR_CODES.VALIDATION_FAILED,
        "Each allowance and deduction is either a fixed amount or a percent of basic salary",
      );
    }
  }

  let versionId: string;
  try {
    const [row] = await tx.savepoint(
      (sp) => sp<{ id: string }[]>`
        INSERT INTO app.payroll_salary_versions (
          school_id, profile_id, effective_from, currency_id, basic_minor, income_tax_minor,
          created_by
        ) VALUES (
          ${schoolId}::uuid, ${profileId}::uuid, ${effectiveFrom}::date, ${currency.id}::uuid,
          ${String(salary.basic_minor)}::bigint, ${String(salary.income_tax_minor ?? 0)}::bigint,
          ${userId}::uuid
        )
        RETURNING id
      `,
    );
    versionId = row!.id;
  } catch (error) {
    conflictOnDuplicate(error);
  }
  for (const [index, { kind, code, item }] of components.entries()) {
    await tx`
      INSERT INTO app.payroll_salary_components (
        school_id, version_id, kind, code, label, amount_minor, percent, sort_order
      ) VALUES (
        ${schoolId}::uuid, ${versionId}::uuid, ${kind}, ${code}, ${cleanText(item.label)},
        ${item.amount_minor === undefined || item.amount_minor === null ? null : String(item.amount_minor)}::bigint,
        ${item.percent === undefined || item.percent === null ? null : String(item.percent)}::numeric,
        ${index}
      )
    `;
  }
  return versionId;
}

/** The user must be one of the school's staff. */
async function assertStaffUser(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
): Promise<void> {
  const [row] = await tx<{ ok: boolean }[]>`
    SELECT true AS ok FROM app.user_roles
    WHERE school_id = ${schoolId}::uuid AND user_id = ${userId}::uuid
      AND role::text = ANY(${[...SCHOOL_STAFF_ROLES]}::text[])
    LIMIT 1
  `;
  if (!row) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "Only a member of the school's staff can be put on payroll",
    );
  }
}

function assertDates(startDate: string, endDate: string | null | undefined): void {
  if (endDate && endDate < startDate) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "The last day of employment is before the first",
    );
  }
}

const PHONE_PATTERN = /^\+?[0-9][0-9 ()-]{5,29}$/;
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Trimmed person fields; empty text clears. Only the fields present in `body`. */
function personFieldsOf(body: PersonFields): Partial<Record<keyof PersonFields, string | null>> {
  const fields: Partial<Record<keyof PersonFields, string | null>> = {};
  for (const key of [
    "full_name",
    "full_name_ar",
    "national_id",
    "job_title",
    "phone",
    "contact_email",
  ] as const) {
    if (body[key] !== undefined) fields[key] = cleanText(body[key]);
  }
  if (fields.phone && !PHONE_PATTERN.test(fields.phone)) {
    throw new CodedHttpException(400, ERROR_CODES.VALIDATION_FAILED, "Not a valid phone number");
  }
  if (fields.contact_email && !EMAIL_PATTERN.test(fields.contact_email)) {
    throw new CodedHttpException(400, ERROR_CODES.VALIDATION_FAILED, "Not a valid email address");
  }
  return fields;
}

/**
 * Someone with an account is named by it; someone without one needs a name of their own (English,
 * Arabic, or both). The database checks the same (ck_payroll_staff_profiles_person).
 */
function assertPerson(
  hasAccount: boolean,
  names: { full_name: string | null; full_name_ar: string | null },
): void {
  const named = names.full_name !== null || names.full_name_ar !== null;
  if (hasAccount && named) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "The name of someone with a Studafy account comes from their account",
    );
  }
  if (!hasAccount && !named) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "Give the person's name in English or Arabic",
    );
  }
}

/** What the audit log keeps of the person: names and job title, never the ID number or contact. */
function personAudit(fields: Partial<Record<keyof PersonFields, string | null>>) {
  const audit: Record<string, unknown> = {};
  if (fields.full_name !== undefined) audit.full_name = fields.full_name;
  if (fields.full_name_ar !== undefined) audit.full_name_ar = fields.full_name_ar;
  if (fields.job_title !== undefined) audit.job_title = fields.job_title;
  if (fields.national_id !== undefined) audit.national_id_set = fields.national_id !== null;
  return audit;
}

export async function createStaffProfile(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  body: CreateProfileBody,
): Promise<StaffProfileDetail> {
  const staffUserId = body.user_id ?? null;
  const person = personFieldsOf(body);
  const names = { full_name: person.full_name ?? null, full_name_ar: person.full_name_ar ?? null };
  assertPerson(staffUserId !== null, names);
  if (staffUserId !== null) await assertStaffUser(tx, schoolId, staffUserId);
  assertDates(body.start_date, body.end_date);
  const iban = body.iban ? normalizeIban(body.iban) : null;

  let profileId: string;
  try {
    const [row] = await tx.savepoint(
      (sp) => sp<{ id: string }[]>`
        INSERT INTO app.payroll_staff_profiles (
          school_id, user_id, employee_number, nationality, bank_name, iban, start_date, end_date,
          full_name, full_name_ar, national_id, job_title, phone, contact_email, created_by
        ) VALUES (
          ${schoolId}::uuid, ${staffUserId}::uuid, ${body.employee_number.trim()},
          ${body.nationality ?? null}, ${cleanText(body.bank_name)}, ${iban},
          ${body.start_date}::date, ${body.end_date ?? null}::date, ${names.full_name},
          ${names.full_name_ar}, ${person.national_id ?? null}, ${person.job_title ?? null},
          ${person.phone ?? null}, ${person.contact_email ?? null}, ${userId}::uuid
        )
        RETURNING id
      `,
    );
    profileId = row!.id;
  } catch (error) {
    conflictOnDuplicate(error);
  }
  await insertVersion(
    tx,
    schoolId,
    userId,
    profileId,
    body.salary,
    body.salary.effective_from ?? body.start_date,
  );
  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "payroll_staff_profiles",
    targetId: profileId,
    newValues: {
      user_id: staffUserId,
      has_account: staffUserId !== null,
      ...personAudit(person),
      employee_number: body.employee_number.trim(),
      start_date: body.start_date,
      end_date: body.end_date ?? null,
      bank_details_set: iban !== null,
      salary_effective_from: body.salary.effective_from ?? body.start_date,
    },
  });
  return getStaffProfile(tx, schoolId, profileId);
}

export async function updateStaffProfile(
  tx: TransactionSql,
  schoolId: string,
  profileId: string,
  body: UpdateProfileBody,
): Promise<StaffProfileDetail> {
  const before = await getStaffProfile(tx, schoolId, profileId);
  const startDate = body.start_date ?? before.start_date;
  const endDate = body.end_date === undefined ? before.end_date : body.end_date;
  assertDates(startDate, endDate);
  const iban =
    body.iban === undefined ? before.iban : body.iban === null ? null : normalizeIban(body.iban);
  const bankName = body.bank_name === undefined ? before.bank_name : cleanText(body.bank_name);
  const nationality = body.nationality === undefined ? before.nationality : body.nationality;
  const employeeNumber = body.employee_number?.trim() ?? before.employee_number;
  const isActive = body.is_active ?? before.is_active;
  const person = personFieldsOf(body);
  const pick = (key: keyof PersonFields, current: string | null) =>
    person[key] === undefined ? current : person[key];
  const fullName = pick("full_name", before.full_name);
  const fullNameAr = pick("full_name_ar", before.full_name_ar);
  const nationalId = pick("national_id", before.national_id);
  const jobTitle = pick("job_title", before.job_title);
  const phone = pick("phone", before.phone);
  // `email` shows the account's own email for someone with one; only the contact email is stored.
  const [stored] = await tx<{ contact_email: string | null }[]>`
    SELECT contact_email FROM app.payroll_staff_profiles
    WHERE school_id = ${schoolId}::uuid AND id = ${profileId}::uuid
  `;
  const contactEmail = pick("contact_email", stored?.contact_email ?? null);
  if (person.full_name !== undefined || person.full_name_ar !== undefined) {
    assertPerson(before.has_account, { full_name: fullName, full_name_ar: fullNameAr });
  }

  try {
    await tx.savepoint(
      (sp) => sp`
        UPDATE app.payroll_staff_profiles
        SET employee_number = ${employeeNumber},
            nationality = ${nationality},
            bank_name = ${bankName},
            iban = ${iban},
            start_date = ${startDate}::date,
            end_date = ${endDate}::date,
            is_active = ${isActive},
            full_name = ${fullName},
            full_name_ar = ${fullNameAr},
            national_id = ${nationalId},
            job_title = ${jobTitle},
            phone = ${phone},
            contact_email = ${contactEmail},
            updated_at = CURRENT_TIMESTAMP
        WHERE school_id = ${schoolId}::uuid AND id = ${profileId}::uuid
      `,
    );
  } catch (error) {
    conflictOnDuplicate(error);
  }

  const changed: Record<string, unknown> = {};
  const previous: Record<string, unknown> = {};
  const note = (field: string, from: unknown, to: unknown) => {
    if (from === to) return;
    previous[field] = from;
    changed[field] = to;
  };
  note("employee_number", before.employee_number, employeeNumber);
  note("nationality", before.nationality, nationality);
  note("start_date", before.start_date, startDate);
  note("end_date", before.end_date, endDate);
  note("is_active", before.is_active, isActive);
  note("full_name", before.full_name, fullName);
  note("full_name_ar", before.full_name_ar, fullNameAr);
  note("job_title", before.job_title, jobTitle);
  // Personal: the log says they changed, not what to.
  if (before.national_id !== nationalId) {
    previous.national_id = "previous";
    changed.national_id = "changed";
  }
  if (before.phone !== phone || (stored?.contact_email ?? null) !== contactEmail) {
    previous.contact_details = "previous";
    changed.contact_details = "changed";
  }
  // Bank details are personal: the log says they changed, not what to.
  if (before.iban !== iban || before.bank_name !== bankName) {
    previous.bank_details = "previous";
    changed.bank_details = "changed";
  }
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "payroll_staff_profiles",
    targetId: profileId,
    oldValues: previous,
    newValues: changed,
  });
  return getStaffProfile(tx, schoolId, profileId);
}

/**
 * A salary change effective from a date. A version a run has already paid from is never altered; a
 * second change on the same date is refused, so a mistake is corrected by a change on a later date
 * or, before any run used it, by the officer deciding the date.
 */
export async function addSalaryVersion(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  profileId: string,
  salary: SalaryBody,
): Promise<StaffProfileDetail> {
  const profile = await getStaffProfile(tx, schoolId, profileId);
  const effectiveFrom = salary.effective_from ?? (await schoolToday(tx));
  const versionId = await insertVersion(tx, schoolId, userId, profile.id, salary, effectiveFrom);
  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "payroll_salary_versions",
    targetId: versionId,
    newValues: { profile_id: profile.id, effective_from: effectiveFrom },
  });
  return getStaffProfile(tx, schoolId, profileId);
}
