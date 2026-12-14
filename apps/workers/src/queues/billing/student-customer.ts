/**
 * The ERPNext Customer a student is billed as.
 *
 * Studafy names a student's Customer after their admission number, and everything that reads
 * ERPNext back relies on it: the invoice webhook and the invoice re-reads find the student through
 * `app.find_student_id_by_admission_number(customer)` (apps/api finance/invoices/projection.ts),
 * and the family view and the statements ask ERPNext for the ledger of `party = admission number`
 * (finance/family, finance/reports). The Customer's display name (`customer_name`) is the student's
 * own name, which is what ERPNext prints on the invoice.
 *
 * A real school's site has no Customer for a new student, so one is created the first time the
 * student is billed. ERPNext does not let a REST insert choose the document name: under the default
 * Selling Settings ("Customer Name") it names the Customer after `customer_name`, otherwise from a
 * naming series. So the Customer is inserted with the admission number as its `customer_name` (which
 * names it exactly that under the default) and then given the student's name; under any other
 * naming setting it is renamed to the admission number (`frappe.client.rename_doc`).
 *
 * Retry-safe: `customer_details` carries `studafy-student:<student id>`, so a Customer created by
 * an attempt that failed before it was renamed is found and finished rather than duplicated. The
 * caller holds a per-student advisory lock, so two invoices for one student never race here.
 */

import { ERROR_CODES } from "@studafy/constants";

import { ErpNextError } from "./erpnext-client";

import type { ErpNextClient } from "./erpnext-client";
import type { TransactionSql } from "postgres";

const CUSTOMER_PATH = "/api/resource/Customer";
/** Created by the Education app on every site; used when present. */
const STUDENT_CUSTOMER_GROUP = "Student";

export interface StudentCustomerIdentity {
  id: string;
  admissionNumber: string;
  name: string;
}

export class StudentCustomerError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "StudentCustomerError";
    this.statusCode = statusCode;
    this.code = ERROR_CODES.INVOICE_STUDENT_NOT_FOUND;
  }
}

/** The student's admission number and display name, in the school. */
export async function loadStudentCustomerIdentity(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
): Promise<StudentCustomerIdentity> {
  const [student] = await tx<
    { admission_number: string; first_name: string | null; last_name: string | null }[]
  >`
    SELECT s.admission_number, s.first_name, s.last_name
    FROM app.students s
    WHERE s.id = ${studentId}::uuid AND s.school_id = ${schoolId}::uuid
  `;
  if (!student) {
    throw new StudentCustomerError(404, `Student ${studentId} not found`);
  }
  const name = [student.first_name, student.last_name]
    .map((part) => part?.trim() ?? "")
    .filter(Boolean)
    .join(" ");
  return {
    id: studentId,
    admissionNumber: student.admission_number,
    name: name || student.admission_number,
  };
}

/** The marker in `customer_details` that ties a Customer to its Studafy student. */
export function studentCustomerMarker(studentId: string): string {
  return `studafy-student:${studentId}`;
}

function listPath(filters: unknown[], fields: string[]): string {
  return (
    `${CUSTOMER_PATH}?filters=${encodeURIComponent(JSON.stringify(filters))}` +
    `&fields=${encodeURIComponent(JSON.stringify(fields))}&limit_page_length=1`
  );
}

interface CustomerRow {
  name: string;
  customer_name?: string | null;
}

async function findCustomer(
  client: ErpNextClient,
  filters: unknown[],
): Promise<CustomerRow | null> {
  const response = await client.get<{ data: CustomerRow[] }>(
    listPath(filters, ["name", "customer_name"]),
  );
  return response.data.data[0] ?? null;
}

async function studentGroupExists(client: ErpNextClient): Promise<boolean> {
  const filters = encodeURIComponent(JSON.stringify([["name", "=", STUDENT_CUSTOMER_GROUP]]));
  const response = await client.get<{ data: { name: string }[] }>(
    `/api/resource/Customer%20Group?filters=${filters}&limit_page_length=1`,
  );
  return response.data.data.length > 0;
}

async function setDisplayName(
  client: ErpNextClient,
  customer: string,
  name: string,
): Promise<void> {
  await client.put(`${CUSTOMER_PATH}/${encodeURIComponent(customer)}`, { customer_name: name });
}

/**
 * Make sure the student's Customer exists on the school's site, named after their admission
 * number, and return that name.
 */
export async function ensureStudentCustomer(
  client: ErpNextClient,
  student: StudentCustomerIdentity,
): Promise<string> {
  const target = student.admissionNumber;

  const existing = await findCustomer(client, [["name", "=", target]]);
  if (existing) {
    // Finish a creation that stopped before the display name was set (it still reads as the
    // admission number). A name the school chose otherwise is left alone.
    if (existing.customer_name === target && student.name !== target) {
      await setDisplayName(client, target, student.name);
    }
    return target;
  }

  const marker = studentCustomerMarker(student.id);
  let created = await findCustomer(client, [["customer_details", "=", marker]]);
  if (!created) {
    const payload: Record<string, unknown> = {
      customer_name: target,
      customer_type: "Individual",
      customer_details: marker,
    };
    if (await studentGroupExists(client)) payload.customer_group = STUDENT_CUSTOMER_GROUP;
    try {
      const response = await client.post<{ data: CustomerRow }>(CUSTOMER_PATH, payload);
      created = response.data.data;
    } catch (error) {
      // A duplicate means someone else got there first (outside Studafy's lock): adopt theirs.
      if (!(error instanceof ErpNextError && error.status === 409)) throw error;
      const raced = await findCustomer(client, [["name", "=", target]]);
      if (!raced) throw error;
      created = raced;
    }
  }

  if (created.name !== target) {
    await client.post("/api/method/frappe.client.rename_doc", {
      doctype: "Customer",
      old_name: created.name,
      new_name: target,
    });
  }
  // Renaming under "Customer Name" naming also rewrites customer_name; set it last either way.
  await setDisplayName(client, target, student.name);
  return target;
}
