/**
 * Names for the refunds list: a refund row carries ids only (student, maker, checker, ERPNext
 * invoice), and finance's own role cannot read students or other staff. These reads run through
 * `withStudentIdentityTx`, and only names, admission numbers and the invoice's local id leave.
 */

import { likeContains } from "../../../lib/sql/like";
import { phoneSearchPattern } from "../family-accounts/service";
import { studentFamilies } from "../students/service";

import type { TransactionSql } from "postgres";

/** Most students one search narrows the list to; a broader term should be refined. */
export const REFUND_SEARCH_STUDENT_LIMIT = 500;

/**
 * The students a refunds search term names: by name, admission number, family name, or (for a
 * phone-shaped term) a guardian's phone digits.
 */
export async function refundSearchStudentIds(
  tx: TransactionSql,
  schoolId: string,
  term: string,
): Promise<string[]> {
  const pattern = likeContains(term);
  const phonePattern = phoneSearchPattern(term);
  const rows = await tx<{ id: string }[]>`
    SELECT student.id
    FROM app.students AS student
    WHERE student.school_id = ${schoolId}::uuid
      AND (
        student.first_name || ' ' || student.last_name ILIKE ${pattern}
        OR coalesce(student.preferred_name, '') || ' ' || student.last_name ILIKE ${pattern}
        OR student.admission_number ILIKE ${pattern}
        OR EXISTS (
          SELECT 1
          FROM app.parent_child_links AS link
          JOIN app.families AS family
            ON family.id = link.family_id AND family.school_id = link.school_id
          WHERE link.school_id = student.school_id AND link.student_id = student.id
            AND family.display_name ILIKE ${pattern}
        )
        ${
          phonePattern
            ? tx`OR EXISTS (
                SELECT 1
                FROM app.parent_child_links AS link
                JOIN app.users AS guardian
                  ON guardian.id = link.parent_user_id AND guardian.school_id = link.school_id
                WHERE link.school_id = student.school_id AND link.student_id = student.id
                  AND regexp_replace(coalesce(guardian.phone, ''), '[^0-9]', '', 'g')
                    LIKE ${phonePattern}
              )`
            : tx``
        }
      )
    ORDER BY student.id
    LIMIT ${REFUND_SEARCH_STUDENT_LIMIT}
  `;
  return rows.map((row) => row.id);
}

export interface RefundLabels {
  student_name: string | null;
  admission_number: string | null;
  family_id: string | null;
  family_name: string | null;
  invoice_id: string | null;
  maker_name: string | null;
  checker_name: string | null;
}

interface LabelledRefund {
  id: string;
  student_id: string;
  erpnext_invoice_id: string;
  maker_id: string;
  checker_id: string | null;
}

/** Names for each refund, by refund id. */
export async function refundLabels(
  tx: TransactionSql,
  schoolId: string,
  refunds: readonly LabelledRefund[],
): Promise<Map<string, RefundLabels>> {
  if (refunds.length === 0) return new Map();
  const studentIds = [...new Set(refunds.map((refund) => refund.student_id))];
  const userIds = [
    ...new Set(
      refunds.flatMap((refund) =>
        refund.checker_id ? [refund.maker_id, refund.checker_id] : [refund.maker_id],
      ),
    ),
  ];
  const docnames = [...new Set(refunds.map((refund) => refund.erpnext_invoice_id))];

  const [families, admissions, users, invoices] = await Promise.all([
    studentFamilies(tx, schoolId, studentIds),
    tx<{ id: string; admission_number: string }[]>`
      SELECT id, admission_number FROM app.students
      WHERE school_id = ${schoolId}::uuid AND id = ANY(${studentIds}::uuid[])
    `,
    tx<{ id: string; name: string }[]>`
      SELECT id, coalesce(display_name, email, '') AS name FROM app.users
      WHERE school_id = ${schoolId}::uuid AND id = ANY(${userIds}::uuid[])
    `,
    tx<{ id: string; erpnext_docname: string }[]>`
      SELECT id, erpnext_docname FROM app.invoice_cache
      WHERE school_id = ${schoolId}::uuid AND erpnext_docname = ANY(${docnames}::text[])
    `,
  ]);
  const admissionById = new Map(admissions.map((row) => [row.id, row.admission_number]));
  const userName = new Map(users.map((row) => [row.id, row.name || null]));
  const invoiceByDocname = new Map(invoices.map((row) => [row.erpnext_docname, row.id]));

  return new Map(
    refunds.map((refund) => {
      const family = families.get(refund.student_id);
      return [
        refund.id,
        {
          student_name: family?.student_name ?? null,
          admission_number: admissionById.get(refund.student_id) ?? null,
          family_id: family?.family_id ?? null,
          family_name: family?.family_name ?? null,
          invoice_id: invoiceByDocname.get(refund.erpnext_invoice_id) ?? null,
          maker_name: userName.get(refund.maker_id) ?? null,
          checker_name: refund.checker_id ? (userName.get(refund.checker_id) ?? null) : null,
        },
      ];
    }),
  );
}
