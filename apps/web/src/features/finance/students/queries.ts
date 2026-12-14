import { api } from "../../../lib/api";

import type { Invoice } from "../invoices/queries";
import type { components } from "@studafy/api-client";

export type FinanceStudentIdentity = components["schemas"]["FinanceStudentIdentity"];
export type Installment = components["schemas"]["Installment"];

export function financeStudentQueryKey(studentId: string) {
  return ["finance", "students", studentId] as const;
}

export async function fetchFinanceStudent(studentId: string): Promise<FinanceStudentIdentity> {
  const { data } = await api.GET("/api/finance/students/{studentId}", {
    params: { path: { studentId } },
  });
  if (!data) throw new Error("Student not found.");
  return data as FinanceStudentIdentity;
}

/** A student's invoices, newest first: one page of 100 covers years of billing for one child. */
export async function fetchStudentInvoices(studentId: string): Promise<Invoice[]> {
  const { data } = await api.GET("/api/finance/invoices", {
    params: { query: { student_id: studentId, limit: 100 } },
  });
  return (data?.invoices ?? []) as Invoice[];
}

export async function fetchStudentInstallments(studentId: string): Promise<Installment[]> {
  const { data } = await api.GET("/api/finance/students/{studentId}/installments", {
    params: { path: { studentId }, query: { limit: 100, offset: 0 } },
  });
  return (data?.installments ?? []) as Installment[];
}

export type StudentAccount = components["schemas"]["FinanceStudentAccount"];
export type StudentAccountBalance = components["schemas"]["FinanceStudentAccountBalance"];
export type StudentAccountOptions = components["schemas"]["FinanceStudentAccountOptions"];
export type StudentGuardian = components["schemas"]["FinanceStudentGuardian"];

export type StudentStatusFilter =
  "" | "applicant" | "enrolled" | "suspended" | "graduated" | "withdrawn" | "archived";

export interface StudentAccountFilters {
  search: string;
  gradeLevelId: string;
  sectionId: string;
  balance: "" | "outstanding" | "overdue";
  status: StudentStatusFilter;
  sort: "name" | "outstanding";
}

export const STUDENT_ACCOUNTS_PAGE_SIZE = 25;
/** The largest page the API serves; the Excel export reads the whole list in pages this size. */
const EXPORT_PAGE_SIZE = 500;

/** Every students-list query sits under this key. */
export const STUDENT_ACCOUNTS_KEY = ["finance", "student-accounts"] as const;

function accountQuery(filters: StudentAccountFilters, limit: number, offset: number) {
  return {
    search: filters.search.trim() || undefined,
    grade_level_id: filters.gradeLevelId || undefined,
    section_id: filters.sectionId || undefined,
    balance: filters.balance || undefined,
    status: filters.status || undefined,
    sort: filters.sort,
    limit,
    offset,
  };
}

export async function fetchStudentAccountsPage(
  filters: StudentAccountFilters,
  offset: number,
  limit: number = STUDENT_ACCOUNTS_PAGE_SIZE,
): Promise<{ items: StudentAccount[]; total: number }> {
  const { data } = await api.GET("/api/finance/student-accounts", {
    params: { query: accountQuery(filters, limit, offset) },
  });
  if (!data) throw new Error("Students could not be loaded.");
  return { items: data.students as StudentAccount[], total: data.total };
}

/** Every student matching the filters, for the Excel export. */
export async function fetchAllStudentAccounts(
  filters: StudentAccountFilters,
): Promise<StudentAccount[]> {
  const all: StudentAccount[] = [];
  for (;;) {
    const page = await fetchStudentAccountsPage(filters, all.length, EXPORT_PAGE_SIZE);
    all.push(...page.items);
    if (page.items.length === 0 || all.length >= page.total) return all;
  }
}

export async function fetchStudentAccountOptions(): Promise<StudentAccountOptions> {
  const { data } = await api.GET("/api/finance/student-accounts/options");
  if (!data) throw new Error("Student filters could not be loaded.");
  return data as StudentAccountOptions;
}
