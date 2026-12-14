/**
 * What an ERPNext Fee Structure needs before ERPNext accepts it, created on the school's behalf.
 *
 * A school never sees its ERPNext site (it is private to Studafy), so nothing a structure depends on
 * can be left for the school to set up there. ERPNext (with Frappe Education) refuses a structure
 * without a Program and an Academic Year, needs a receivable account, and accounts each fee to the
 * income account of its Fee Category. On a new school's site none of those exist yet, so before a
 * structure is written this module makes sure that:
 *
 *   - the **Academic Year** exists, named and dated like the Studafy academic year the structure
 *     is for (the school's active year when none is chosen);
 *   - the **Program** exists, named after the Studafy grade the structure is for, or
 *     {@link ALL_GRADES_PROGRAM} for a structure that is not for one grade;
 *   - every **Fee Category** of its components exists (a new name is created; creating one creates
 *     the Item invoices bill under) with the company's default income account and cost center for
 *     the company, added to an existing category that has none;
 *   - the structure carries the **company** and its default receivable account and cost center,
 *     read from the Company document.
 *
 * Every step is idempotent: an existing record is used as it is, and one created concurrently by
 * another request is adopted. Existence is checked through list filters rather than by document
 * path, so a name with a character that does not survive a URL path still resolves.
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { ErpNextError } from "../../../erpnext/client";

import type { TenantErpNext } from "../client/tenant-client";
import type { TransactionSql } from "postgres";

/** The Program of a structure that is not for one grade. */
export const ALL_GRADES_PROGRAM = "All Grades";

/** The fee category the Student AI line is billed under; created by the invoice worker. */
const STUDENT_AI_FEE_CATEGORY = "Student AI";

export interface CompanyAccounts {
  company: string;
  receivableAccount: string | null;
  incomeAccount: string | null;
  costCenter: string | null;
}

interface RequestOptions {
  acceptLanguage?: string;
}

async function findNames(
  erpnext: TenantErpNext,
  doctype: string,
  filters: unknown[],
  options: RequestOptions,
  limit = 1,
): Promise<string[]> {
  const query =
    `filters=${encodeURIComponent(JSON.stringify(filters))}` +
    `&fields=${encodeURIComponent(JSON.stringify(["name"]))}&limit_page_length=${limit}`;
  const response = await erpnext.get<{ data: { name: string }[] }>(
    `/api/resource/${encodeURIComponent(doctype)}?${query}`,
    options,
  );
  return response.data.data.map((row) => row.name);
}

async function exists(
  erpnext: TenantErpNext,
  doctype: string,
  name: string,
  options: RequestOptions,
): Promise<boolean> {
  return (await findNames(erpnext, doctype, [["name", "=", name]], options)).length > 0;
}

/** Insert a document, treating "it already exists" (a concurrent insert) as success. */
async function insertIfMissing(
  erpnext: TenantErpNext,
  doctype: string,
  body: Record<string, unknown>,
  options: RequestOptions,
): Promise<void> {
  try {
    await erpnext.post(`/api/resource/${encodeURIComponent(doctype)}`, body, options);
  } catch (error) {
    if (error instanceof ErpNextError && error.status === 409) return;
    throw error;
  }
}

/** The site's company (Global Defaults) and the accounts a fee structure and its fees book to. */
export async function resolveCompanyAccounts(
  erpnext: TenantErpNext,
  options: RequestOptions = {},
): Promise<CompanyAccounts> {
  const defaults = await erpnext.get<{ data: { default_company?: string | null } }>(
    "/api/resource/Global%20Defaults/Global%20Defaults",
    options,
  );
  let company = defaults.data.data.default_company?.trim() || null;
  if (!company) {
    [company = null] = await findNames(erpnext, "Company", [], options);
  }
  if (!company) {
    throw new CodedHttpException(
      503,
      ERROR_CODES.ERPNEXT_NOT_CONFIGURED,
      "The school's finance site has no company yet",
    );
  }

  const query =
    `filters=${encodeURIComponent(JSON.stringify([["name", "=", company]]))}` +
    `&fields=${encodeURIComponent(
      JSON.stringify([
        "name",
        "default_receivable_account",
        "default_income_account",
        "cost_center",
      ]),
    )}&limit_page_length=1`;
  const response = await erpnext.get<{
    data: {
      default_receivable_account?: string | null;
      default_income_account?: string | null;
      cost_center?: string | null;
    }[];
  }>(`/api/resource/Company?${query}`, options);
  const row = response.data.data[0];
  return {
    company,
    receivableAccount: row?.default_receivable_account ?? null,
    incomeAccount: row?.default_income_account ?? null,
    costCenter: row?.cost_center ?? null,
  };
}

export interface StudafyAcademicYear {
  id: string;
  name: string;
  starts_on: string;
  ends_on: string;
}

/**
 * The Studafy academic year a structure is for: the one asked for, or the school's active year.
 * Refused when there is neither, because ERPNext refuses a structure without one.
 */
export async function loadAcademicYear(
  tx: TransactionSql,
  schoolId: string,
  academicYearId: string | undefined,
): Promise<StudafyAcademicYear> {
  const [year] = academicYearId
    ? await tx<StudafyAcademicYear[]>`
        SELECT id, name, starts_on::text AS starts_on, ends_on::text AS ends_on
        FROM app.academic_years
        WHERE school_id = ${schoolId}::uuid AND id = ${academicYearId}::uuid
      `
    : await tx<StudafyAcademicYear[]>`
        SELECT id, name, starts_on::text AS starts_on, ends_on::text AS ends_on
        FROM app.academic_years
        WHERE school_id = ${schoolId}::uuid AND status = 'active'
      `;
  if (!year) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      academicYearId
        ? "Academic year not found"
        : "Choose the academic year this fee structure is for",
    );
  }
  return year;
}

/** The Program name for a Studafy grade (its name), or ALL_GRADES_PROGRAM without one. */
export async function loadGradeProgram(
  tx: TransactionSql,
  schoolId: string,
  gradeLevelId: string | null | undefined,
): Promise<string> {
  if (!gradeLevelId) return ALL_GRADES_PROGRAM;
  const [grade] = await tx<{ name: string }[]>`
    SELECT name FROM app.grade_levels
    WHERE school_id = ${schoolId}::uuid AND id = ${gradeLevelId}::uuid
  `;
  if (!grade) {
    throw new CodedHttpException(400, ERROR_CODES.VALIDATION_FAILED, "Grade not found");
  }
  return grade.name;
}

export async function ensureAcademicYear(
  erpnext: TenantErpNext,
  year: StudafyAcademicYear,
  options: RequestOptions = {},
): Promise<string> {
  if (!(await exists(erpnext, "Academic Year", year.name, options))) {
    await insertIfMissing(
      erpnext,
      "Academic Year",
      {
        academic_year_name: year.name,
        year_start_date: year.starts_on,
        year_end_date: year.ends_on,
      },
      options,
    );
  }
  return year.name;
}

export async function ensureProgram(
  erpnext: TenantErpNext,
  program: string,
  options: RequestOptions = {},
): Promise<string> {
  if (!(await exists(erpnext, "Program", program, options))) {
    await insertIfMissing(erpnext, "Program", { program_name: program }, options);
  }
  return program;
}

interface FeeCategoryDefault {
  name?: string;
  company?: string | null;
  income_account?: string | null;
  selling_cost_center?: string | null;
}

/**
 * Every named Fee Category exists and books to the company's income account. A category that
 * already has accounting defaults for the company keeps them: the school (or Studafy's support)
 * may have chosen another income account on purpose.
 */
export async function ensureFeeCategories(
  erpnext: TenantErpNext,
  categories: readonly string[],
  accounts: CompanyAccounts,
  options: RequestOptions = {},
): Promise<void> {
  const companyDefault: FeeCategoryDefault = {
    company: accounts.company,
    income_account: accounts.incomeAccount,
    selling_cost_center: accounts.costCenter,
  };

  for (const category of new Set(categories.map((name) => name.trim()).filter(Boolean))) {
    const [existing] = await findNames(erpnext, "Fee Category", [["name", "=", category]], options);
    if (!existing) {
      await insertIfMissing(
        erpnext,
        "Fee Category",
        {
          category_name: category,
          ...(accounts.incomeAccount ? { item_defaults: [companyDefault] } : {}),
        },
        options,
      );
      continue;
    }
    if (!accounts.incomeAccount) continue;

    const path = `/api/resource/Fee%20Category/${encodeURIComponent(existing)}`;
    const doc = await erpnext.get<{ data: { item_defaults?: FeeCategoryDefault[] } }>(
      path,
      options,
    );
    const defaults = doc.data.data.item_defaults ?? [];
    if (defaults.some((row) => row.company === accounts.company)) continue;
    await erpnext.put(
      path,
      {
        item_defaults: [
          ...defaults.map(({ name, company, income_account, selling_cost_center }) => ({
            name,
            company,
            income_account,
            selling_cost_center,
          })),
          companyDefault,
        ],
      },
      options,
    );
  }
}

/** The school's Fee Category names, for the builder's category picker. */
export async function listFeeCategories(
  erpnext: TenantErpNext,
  options: RequestOptions = {},
): Promise<string[]> {
  const names = await findNames(erpnext, "Fee Category", [], options, 500);
  return names
    .filter((name) => name !== STUDENT_AI_FEE_CATEGORY)
    .sort((a, b) => a.localeCompare(b));
}
