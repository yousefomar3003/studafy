/**
 * Year-end carry-over (000290): what families still owe from earlier academic years.
 *
 * ERPNext invoices are not bound to a year and nothing moves in the ledger when a year ends: an
 * unpaid invoice stays owed. This module only groups the unpaid invoices of the local read model by
 * the year they bill for, so the family statement can show "previous years' balance" next to this
 * year's charges and finance can list, per family, what each earlier year carried forward.
 *
 * A debt's year: the invoice's own academic year (its fee structure's), else the year its issue date
 * falls in, else "unknown". Opening balances (what was owed before Studafy) are their own column.
 */

import { formatMinorUnits } from "../currency";

import type { TransactionSql } from "postgres";

export type CarryOverBucketKind = "opening" | "year" | "unknown";

export interface CarryOverBucket {
  key: string;
  kind: CarryOverBucketKind;
  academic_year_id: string | null;
  name: string | null;
  starts_on: string | null;
}

interface CarryOverRow {
  student_id: string;
  currency: string;
  minor_unit: number;
  is_opening: boolean;
  is_previous: boolean;
  year_id: string | null;
  year_name: string | null;
  starts_on: string | null;
  outstanding: string;
}

export interface CarryOverAmount {
  amount: string;
  amount_minor: number;
}

export interface StudentsCarryOver {
  currency: string;
  currency_minor_unit: number;
  current_year_outstanding: string;
  current_year_outstanding_minor: number;
  previous_years_outstanding: string;
  previous_years_outstanding_minor: number;
  previous_years: (CarryOverBucket & CarryOverAmount)[];
}

function bucketOf(row: CarryOverRow): CarryOverBucket {
  if (row.is_opening) {
    return { key: "opening", kind: "opening", academic_year_id: null, name: null, starts_on: null };
  }
  if (row.year_id) {
    return {
      key: row.year_id,
      kind: "year",
      academic_year_id: row.year_id,
      name: row.year_name,
      starts_on: row.starts_on,
    };
  }
  return { key: "unknown", kind: "unknown", academic_year_id: null, name: null, starts_on: null };
}

/** Opening balances first, then years oldest first, then debts of no known year. */
export function compareBuckets(a: CarryOverBucket, b: CarryOverBucket): number {
  const rank = (bucket: CarryOverBucket) =>
    bucket.kind === "opening" ? 0 : bucket.kind === "year" ? 1 : 2;
  return rank(a) - rank(b) || (a.starts_on ?? "").localeCompare(b.starts_on ?? "");
}

function amount(minor: bigint, unit: number): CarryOverAmount {
  return { amount: formatMinorUnits(minor, unit), amount_minor: Number(minor) };
}

/** Unpaid invoices, summed per student, currency and year. `studentIds` null: the whole school. */
async function carryOverRows(
  tx: TransactionSql,
  schoolId: string,
  studentIds: readonly string[] | null,
): Promise<CarryOverRow[]> {
  return tx<CarryOverRow[]>`
    SELECT ic.student_id, c.code AS currency, c.minor_unit,
           coalesce(ic.erpnext_payload ->> 'is_opening', 'No') = 'Yes' AS is_opening,
           app.invoice_is_previous_year(ic.school_id, ic.academic_year_id, ic.issued_date,
                                        ic.erpnext_payload) AS is_previous,
           year.id AS year_id, year.name AS year_name, year.starts_on::text AS starts_on,
           sum(ic.outstanding_amount_minor)::text AS outstanding
    FROM app.invoice_cache AS ic
    JOIN app.currencies AS c ON c.id = ic.currency_id
    LEFT JOIN LATERAL (
      SELECT y.id FROM app.academic_years AS y
      WHERE ic.academic_year_id IS NULL AND y.school_id = ic.school_id
        AND ic.issued_date BETWEEN y.starts_on AND y.ends_on
      ORDER BY y.starts_on DESC
      LIMIT 1
    ) AS issued_year ON true
    LEFT JOIN app.academic_years AS year
      ON year.id = coalesce(ic.academic_year_id, issued_year.id) AND year.school_id = ic.school_id
    WHERE ic.school_id = ${schoolId}::uuid
      AND lower(ic.erpnext_status) NOT IN ('draft', 'cancelled')
      AND ic.outstanding_amount_minor > 0
      ${studentIds === null ? tx`` : tx`AND ic.student_id = ANY(${[...studentIds]}::uuid[])`}
    GROUP BY 1, 2, 3, 4, 5, 6, 7, 8
  `;
}

function summarize(rows: readonly CarryOverRow[]): StudentsCarryOver[] {
  const byCurrency = new Map<
    string,
    {
      unit: number;
      current: bigint;
      previous: bigint;
      buckets: Map<string, CarryOverBucket & { minor: bigint }>;
    }
  >();
  for (const row of rows) {
    const entry = byCurrency.get(row.currency) ?? {
      unit: row.minor_unit,
      current: 0n,
      previous: 0n,
      buckets: new Map(),
    };
    const minor = BigInt(row.outstanding);
    if (row.is_previous) {
      entry.previous += minor;
      const bucket = bucketOf(row);
      const existing = entry.buckets.get(bucket.key) ?? { ...bucket, minor: 0n };
      existing.minor += minor;
      entry.buckets.set(bucket.key, existing);
    } else {
      entry.current += minor;
    }
    byCurrency.set(row.currency, entry);
  }
  return [...byCurrency].map(([currency, entry]) => ({
    currency,
    currency_minor_unit: entry.unit,
    current_year_outstanding: formatMinorUnits(entry.current, entry.unit),
    current_year_outstanding_minor: Number(entry.current),
    previous_years_outstanding: formatMinorUnits(entry.previous, entry.unit),
    previous_years_outstanding_minor: Number(entry.previous),
    previous_years: [...entry.buckets.values()]
      .sort(compareBuckets)
      .map(({ minor, ...bucket }) => ({ ...bucket, ...amount(minor, entry.unit) })),
  }));
}

/** This year's and earlier years' unpaid amounts of a set of students, per currency. */
export async function studentsCarryOver(
  tx: TransactionSql,
  schoolId: string,
  studentIds: readonly string[],
): Promise<StudentsCarryOver[]> {
  if (studentIds.length === 0) return [];
  return summarize(await carryOverRows(tx, schoolId, studentIds));
}

export interface CarryOverReportRow {
  family_id: string | null;
  family_name: string;
  students: { id: string; name: string; admission_number: string }[];
  currency: string;
  currency_minor_unit: number;
  amounts: ({ key: string } & CarryOverAmount)[];
  total: string;
  total_minor: number;
}

export interface CarryOverReport {
  active_year: { id: string; name: string; starts_on: string } | null;
  buckets: CarryOverBucket[];
  rows: CarryOverReportRow[];
  totals: {
    currency: string;
    currency_minor_unit: number;
    amounts: ({ key: string } & CarryOverAmount)[];
    total: string;
    total_minor: number;
  }[];
}

/**
 * Per family (a student with no family stands alone), what each earlier year carried forward.
 * Runs on an identity transaction: it names students and families.
 */
export async function carryOverReport(
  tx: TransactionSql,
  schoolId: string,
): Promise<CarryOverReport> {
  const [active] = await tx<{ id: string; name: string; starts_on: string }[]>`
    SELECT id, name, starts_on::text AS starts_on FROM app.academic_years
    WHERE school_id = ${schoolId}::uuid AND status = 'active'
  `;
  const rows = (await carryOverRows(tx, schoolId, null)).filter((row) => row.is_previous);
  const studentIds = [...new Set(rows.map((row) => row.student_id))];
  const students =
    studentIds.length === 0
      ? []
      : await tx<
          {
            id: string;
            name: string;
            admission_number: string;
            family_id: string | null;
            family_name: string | null;
          }[]
        >`
          SELECT student.id,
                 coalesce(student.preferred_name, student.first_name) || ' ' || student.last_name
                   AS name,
                 student.admission_number, family.id AS family_id,
                 family.display_name AS family_name
          FROM app.students AS student
          LEFT JOIN LATERAL (
            SELECT f.id, f.display_name
            FROM app.parent_child_links AS link
            JOIN app.families AS f ON f.id = link.family_id AND f.school_id = link.school_id
            WHERE link.school_id = student.school_id AND link.student_id = student.id
            ORDER BY f.created_at, f.id
            LIMIT 1
          ) AS family ON true
          WHERE student.school_id = ${schoolId}::uuid AND student.id = ANY(${studentIds}::uuid[])
        `;
  const studentById = new Map(students.map((student) => [student.id, student]));

  const buckets = new Map<string, CarryOverBucket>();
  const groups = new Map<
    string,
    {
      family_id: string | null;
      family_name: string;
      students: Map<string, { id: string; name: string; admission_number: string }>;
      currency: string;
      unit: number;
      amounts: Map<string, bigint>;
    }
  >();
  for (const row of rows) {
    const student = studentById.get(row.student_id);
    const bucket = bucketOf(row);
    buckets.set(bucket.key, bucket);
    const owner = student?.family_id ?? `student:${row.student_id}`;
    const key = `${owner}\u0000${row.currency}`;
    const group = groups.get(key) ?? {
      family_id: student?.family_id ?? null,
      family_name: student?.family_name ?? student?.name ?? row.student_id,
      students: new Map(),
      currency: row.currency,
      unit: row.minor_unit,
      amounts: new Map(),
    };
    if (student) {
      group.students.set(student.id, {
        id: student.id,
        name: student.name,
        admission_number: student.admission_number,
      });
    }
    group.amounts.set(bucket.key, (group.amounts.get(bucket.key) ?? 0n) + BigInt(row.outstanding));
    groups.set(key, group);
  }

  const ordered = [...buckets.values()].sort(compareBuckets);
  const reportRows = [...groups.values()]
    .map((group) => {
      const total = [...group.amounts.values()].reduce((sum, value) => sum + value, 0n);
      return {
        family_id: group.family_id,
        family_name: group.family_name,
        students: [...group.students.values()].sort((a, b) => a.name.localeCompare(b.name)),
        currency: group.currency,
        currency_minor_unit: group.unit,
        amounts: ordered
          .filter((bucket) => group.amounts.has(bucket.key))
          .map((bucket) => ({
            key: bucket.key,
            ...amount(group.amounts.get(bucket.key)!, group.unit),
          })),
        total: formatMinorUnits(total, group.unit),
        total_minor: Number(total),
        sortTotal: total,
      };
    })
    .sort((a, b) => (b.sortTotal > a.sortTotal ? 1 : b.sortTotal < a.sortTotal ? -1 : 0))
    .map(({ sortTotal: _sortTotal, ...row }) => row);

  const totalsByCurrency = new Map<string, { unit: number; amounts: Map<string, bigint> }>();
  for (const group of groups.values()) {
    const entry = totalsByCurrency.get(group.currency) ?? { unit: group.unit, amounts: new Map() };
    for (const [key, value] of group.amounts) {
      entry.amounts.set(key, (entry.amounts.get(key) ?? 0n) + value);
    }
    totalsByCurrency.set(group.currency, entry);
  }

  return {
    active_year: active ?? null,
    buckets: ordered,
    rows: reportRows,
    totals: [...totalsByCurrency].map(([currency, entry]) => {
      const total = [...entry.amounts.values()].reduce((sum, value) => sum + value, 0n);
      return {
        currency,
        currency_minor_unit: entry.unit,
        amounts: ordered
          .filter((bucket) => entry.amounts.has(bucket.key))
          .map((bucket) => ({
            key: bucket.key,
            ...amount(entry.amounts.get(bucket.key)!, entry.unit),
          })),
        total: formatMinorUnits(total, entry.unit),
        total_minor: Number(total),
      };
    }),
  };
}
