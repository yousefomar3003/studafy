/**
 * Student opening balances (000288): what families owed before the school moved to Studafy.
 *
 * Upload -> preview -> confirm. The browser converts the officer's workbook to CSV; the upload is
 * read (parse.ts), every row resolved against the school's students and classified `create`,
 * `exists` (posted by an earlier import: its content key is already an invoice's idempotency key)
 * or `error`, and staged in app.opening_balance_import_rows. Nothing reaches ERPNext until the
 * officer confirms; the billing worker then posts each `create` row as a submitted opening Sales
 * Invoice (apps/workers/src/queues/billing/opening-balance.ts). A single balance entered by hand on
 * a student's page is the same thing with one row, confirmed at once.
 *
 * Students are read with the identity-only access every finance student lookup uses (FINANCE cannot
 * see app.students under its role scope); the import itself is written on the caller's own tenant
 * transaction, so the audit trail names them.
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { withTenantTx } from "../../../db/tenant-tx";
import { emitAuditLog } from "../../../middleware/auditEmitter";
import { formatMinorUnits, toMinorUnits } from "../currency";
import { withStudentIdentityTx } from "../students/service";

import {
  OpeningBalanceSheetError,
  openingBalanceKey,
  readOpeningBalanceSheet,
  resolveOpeningBalanceRows,
  type ResolvedOpeningBalanceRow,
  type StudentForMatch,
} from "./parse";

import type { Database } from "../../../db/client";
import type { CurrencyRef } from "../currency";
import type { TransactionSql } from "postgres";

export interface Actor {
  schoolId: string;
  userId: string;
  requestId?: string;
}

export type ImportStatus = "validated" | "queued" | "processing" | "completed" | "failed";

export interface OpeningBalanceImportSummary {
  id: string;
  source: "upload" | "manual";
  file_name: string | null;
  status: ImportStatus;
  currency: string;
  currency_minor_unit: number;
  row_count: number;
  create_rows: number;
  exists_rows: number;
  error_rows: number;
  created_count: number;
  already_existed_count: number;
  failed_count: number;
  pending_count: number;
  total_amount: string;
  total_amount_minor: number;
  uploaded_by: string;
  created_at: string;
  confirmed_at: string | null;
  completed_at: string | null;
}

export interface OpeningBalanceImportRow {
  id: string;
  line_number: number;
  admission_number: string | null;
  student_name: string | null;
  student_id: string | null;
  amount_text: string | null;
  amount: string | null;
  amount_minor: number | null;
  description: string | null;
  due_date_text: string | null;
  original_due_date: string | null;
  action: "create" | "exists" | "error";
  issue: string | null;
  outcome: "pending" | "created" | "already_existed" | "failed" | null;
  erpnext_docname: string | null;
  error_message: string | null;
}

export interface OpeningBalanceImportDetail extends OpeningBalanceImportSummary {
  rows: OpeningBalanceImportRow[];
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** The school's own currency: the one its ERPNext company keeps its books in. */
export async function schoolCurrency(tx: TransactionSql, schoolId: string): Promise<CurrencyRef> {
  const [row] = await tx<{ id: string; code: string; minor_unit: number }[]>`
    SELECT c.id, c.code, c.minor_unit
    FROM app.schools AS s
    JOIN app.currencies AS c ON c.id = s.default_currency_id
    WHERE s.id = ${schoolId}::uuid
  `;
  if (!row) throw new CodedHttpException(404, ERROR_CODES.RESOURCE_NOT_FOUND, "School not found");
  return { id: row.id, code: row.code, minorUnit: row.minor_unit };
}

/** Every student a balance may be posted for, with each name they go by. Identity columns only. */
export async function studentsForMatch(
  tx: TransactionSql,
  schoolId: string,
): Promise<(StudentForMatch & { name: string; status: string })[]> {
  const rows = await tx<
    {
      id: string;
      admission_number: string;
      first_name: string;
      middle_name: string | null;
      last_name: string;
      preferred_name: string | null;
      first_name_ar: string | null;
      middle_name_ar: string | null;
      last_name_ar: string | null;
      status: string;
    }[]
  >`
    SELECT id, admission_number, first_name, middle_name, last_name, preferred_name,
           first_name_ar, middle_name_ar, last_name_ar, status::text AS status
    FROM app.students
    WHERE school_id = ${schoolId}::uuid AND status::text <> 'archived'
    ORDER BY admission_number
  `;
  return rows.map((row) => {
    const join = (...parts: (string | null)[]) =>
      parts
        .map((part) => part?.trim() ?? "")
        .filter(Boolean)
        .join(" ");
    return {
      id: row.id,
      admission_number: row.admission_number,
      status: row.status,
      name: join(row.preferred_name ?? row.first_name, row.last_name),
      names: [
        join(row.first_name, row.middle_name, row.last_name),
        join(row.preferred_name, row.last_name),
        join(row.first_name_ar, row.middle_name_ar, row.last_name_ar),
      ].filter(Boolean),
    };
  });
}

/** Keys already posted, or queued to post, by any import or invoice of the school. */
async function takenKeys(
  tx: TransactionSql,
  schoolId: string,
  keys: readonly string[],
  excludeImportId?: string,
): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const rows = await tx<{ key: string }[]>`
    SELECT studafy_id::text AS key
    FROM app.erpnext_id_mappings
    WHERE school_id = ${schoolId}::uuid
      AND entity = 'invoice'::app.finance_entity_type
      AND studafy_id = ANY(${[...keys]}::uuid[])
    UNION
    SELECT idempotency_key::text
    FROM app.opening_balance_import_rows
    WHERE school_id = ${schoolId}::uuid
      AND idempotency_key = ANY(${[...keys]}::uuid[])
      AND outcome IN ('pending', 'created', 'already_existed')
      ${excludeImportId ? tx`AND import_id <> ${excludeImportId}::uuid` : tx``}
  `;
  return new Set(rows.map((row) => row.key));
}

interface SummaryRecord {
  id: string;
  source: "upload" | "manual";
  file_name: string | null;
  status: ImportStatus;
  currency: string;
  currency_minor_unit: number;
  row_count: number;
  create_rows: number;
  exists_rows: number;
  error_rows: number;
  created_count: number;
  already_existed_count: number;
  failed_count: number;
  pending_count: number;
  total_minor: string;
  uploaded_by: string;
  created_at: Date;
  confirmed_at: Date | null;
  completed_at: Date | null;
}

function toSummary(row: SummaryRecord): OpeningBalanceImportSummary {
  const total = BigInt(row.total_minor);
  return {
    id: row.id,
    source: row.source,
    file_name: row.file_name,
    status: row.status,
    currency: row.currency,
    currency_minor_unit: row.currency_minor_unit,
    row_count: row.row_count,
    create_rows: row.create_rows,
    exists_rows: row.exists_rows,
    error_rows: row.error_rows,
    created_count: row.created_count,
    already_existed_count: row.already_existed_count,
    failed_count: row.failed_count,
    pending_count: row.pending_count,
    total_amount: formatMinorUnits(total, row.currency_minor_unit),
    total_amount_minor: Number(total),
    uploaded_by: row.uploaded_by,
    created_at: row.created_at.toISOString(),
    confirmed_at: row.confirmed_at?.toISOString() ?? null,
    completed_at: row.completed_at?.toISOString() ?? null,
  };
}

function summaries(
  tx: TransactionSql,
  schoolId: string,
  filter: { id?: string; limit?: number; offset?: number },
): Promise<SummaryRecord[]> {
  return tx<SummaryRecord[]>`
    SELECT i.id, i.source, i.file_name, i.status, c.code AS currency,
           c.minor_unit AS currency_minor_unit,
           i.row_count, i.create_rows, i.exists_rows, i.error_rows,
           i.created_count, i.already_existed_count, i.failed_count,
           (SELECT count(*)::int FROM app.opening_balance_import_rows AS r
            WHERE r.import_id = i.id AND r.school_id = i.school_id AND r.outcome = 'pending')
             AS pending_count,
           (SELECT coalesce(sum(r.amount_minor), 0)::text FROM app.opening_balance_import_rows AS r
            WHERE r.import_id = i.id AND r.school_id = i.school_id AND r.action = 'create')
             AS total_minor,
           i.uploaded_by, i.created_at, i.confirmed_at, i.completed_at
    FROM app.opening_balance_imports AS i
    JOIN app.currencies AS c ON c.id = i.currency_id
    WHERE i.school_id = ${schoolId}::uuid
      ${filter.id ? tx`AND i.id = ${filter.id}::uuid` : tx``}
    ORDER BY i.created_at DESC, i.id DESC
    ${filter.limit !== undefined ? tx`LIMIT ${filter.limit} OFFSET ${filter.offset ?? 0}` : tx``}
  `;
}

export async function listOpeningBalanceImports(
  tx: TransactionSql,
  schoolId: string,
  limit: number,
  offset: number,
): Promise<{ imports: OpeningBalanceImportSummary[]; total: number }> {
  const [count] = await tx<{ total: number }[]>`
    SELECT count(*)::int AS total FROM app.opening_balance_imports WHERE school_id = ${schoolId}::uuid
  `;
  const rows = await summaries(tx, schoolId, { limit, offset });
  return { imports: rows.map(toSummary), total: count?.total ?? 0 };
}

export async function getOpeningBalanceImport(
  tx: TransactionSql,
  schoolId: string,
  importId: string,
): Promise<OpeningBalanceImportDetail> {
  const [summary] = await summaries(tx, schoolId, { id: importId });
  if (!summary) {
    throw new CodedHttpException(
      404,
      ERROR_CODES.OPENING_BALANCE_IMPORT_NOT_FOUND,
      "Opening balance import not found",
    );
  }
  const rows = await tx<
    (Omit<OpeningBalanceImportRow, "amount" | "amount_minor"> & { amount_minor: string | null })[]
  >`
    SELECT id, line_number, admission_number, student_name, student_id, amount_text,
           amount_minor::text AS amount_minor, description, due_date_text,
           original_due_date::text AS original_due_date, action, issue, outcome, erpnext_docname,
           error_message
    FROM app.opening_balance_import_rows
    WHERE import_id = ${importId}::uuid AND school_id = ${schoolId}::uuid
    ORDER BY line_number
  `;
  return {
    ...toSummary(summary),
    rows: rows.map((row) => ({
      ...row,
      amount:
        row.amount_minor === null
          ? null
          : formatMinorUnits(BigInt(row.amount_minor), summary.currency_minor_unit),
      amount_minor: row.amount_minor === null ? null : Number(row.amount_minor),
    })),
  };
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

async function insertImport(
  tx: TransactionSql,
  actor: Actor,
  params: {
    source: "upload" | "manual";
    fileName: string | null;
    currencyId: string;
    rows: readonly (ResolvedOpeningBalanceRow & { action: "create" | "exists" | "error" })[];
    confirm: boolean;
  },
): Promise<string> {
  const count = (action: string) => params.rows.filter((row) => row.action === action).length;
  const [created] = await tx<{ id: string }[]>`
    INSERT INTO app.opening_balance_imports (
      school_id, source, file_name, currency_id, status, uploaded_by, confirmed_by, confirmed_at,
      row_count, create_rows, exists_rows, error_rows
    ) VALUES (
      ${actor.schoolId}::uuid, ${params.source}, ${params.fileName}, ${params.currencyId}::uuid,
      ${params.confirm ? "queued" : "validated"}, ${actor.userId}::uuid,
      ${params.confirm ? actor.userId : null}::uuid,
      ${params.confirm ? new Date() : null},
      ${params.rows.length}, ${count("create")}, ${count("exists")}, ${count("error")}
    )
    RETURNING id
  `;
  const importId = created!.id;
  // Chunks keep each INSERT well under the parameter limit for a 5,000-row sheet.
  for (let start = 0; start < params.rows.length; start += 500) {
    const chunk = params.rows.slice(start, start + 500).map((row) => ({
      school_id: actor.schoolId,
      import_id: importId,
      line_number: row.line_number,
      admission_number: row.admission_number || null,
      student_name: row.student_name || null,
      amount_text: row.amount_text || null,
      description: row.description || null,
      due_date_text: row.due_date_text || null,
      student_id: row.student_id,
      amount_minor: row.amount_minor === null ? null : row.amount_minor.toString(),
      original_due_date: row.original_due_date,
      idempotency_key: row.action === "error" ? null : row.idempotency_key,
      action: row.action,
      issue: row.action === "error" ? row.issue : null,
      outcome: params.confirm && row.action === "create" ? "pending" : null,
    }));
    await tx`INSERT INTO app.opening_balance_import_rows ${tx(chunk)}`;
  }
  return importId;
}

/** Cells longer than a column allows are clipped for storage; the row is still judged on them. */
function clip(row: ResolvedOpeningBalanceRow): ResolvedOpeningBalanceRow {
  return {
    ...row,
    admission_number: row.admission_number.slice(0, 100),
    student_name: row.student_name.slice(0, 300),
    amount_text: row.amount_text.slice(0, 100),
    description: row.description.slice(0, 140),
    due_date_text: row.due_date_text.slice(0, 100),
  };
}

/** Stage an uploaded sheet as a preview. Nothing is posted. */
export async function stageOpeningBalanceImport(
  database: Database,
  actor: Actor,
  body: { file_name: string; csv: string },
): Promise<OpeningBalanceImportDetail> {
  let raw;
  try {
    raw = readOpeningBalanceSheet(body.csv);
  } catch (error) {
    if (error instanceof OpeningBalanceSheetError) {
      throw new CodedHttpException(400, ERROR_CODES.IMPORT_VALIDATION_FAILED, error.message);
    }
    throw error;
  }

  const { currency, resolved } = await withStudentIdentityTx(
    database,
    actor.schoolId,
    async (tx) => {
      const currencyRef = await schoolCurrency(tx, actor.schoolId);
      const rows = resolveOpeningBalanceRows(raw, await studentsForMatch(tx, actor.schoolId), {
        schoolId: actor.schoolId,
        currency: currencyRef.code,
        minorUnit: currencyRef.minorUnit,
      });
      const taken = await takenKeys(
        tx,
        actor.schoolId,
        rows.flatMap((row) => (row.idempotency_key ? [row.idempotency_key] : [])),
      );
      return {
        currency: currencyRef,
        resolved: rows.map((row) => ({
          ...clip(row),
          action:
            row.issue !== null
              ? ("error" as const)
              : taken.has(row.idempotency_key!)
                ? ("exists" as const)
                : ("create" as const),
        })),
      };
    },
  );

  return withTenantTx(database, actor, async (tx) => {
    const importId = await insertImport(tx, actor, {
      source: "upload",
      fileName: body.file_name,
      currencyId: currency.id,
      rows: resolved,
      confirm: false,
    });
    await emitAuditLog(tx, {
      action: "insert",
      targetTable: "opening_balance_imports",
      targetId: importId,
      newValues: { file_name: body.file_name, row_count: resolved.length, status: "validated" },
    });
    return getOpeningBalanceImport(tx, actor.schoolId, importId);
  });
}

/**
 * Confirm a preview: its creatable rows become pending for the worker. Rows another import has
 * posted since the preview are re-checked and kept out. Returns whether there is anything to post.
 */
export async function confirmOpeningBalanceImport(
  tx: TransactionSql,
  actor: Actor,
  importId: string,
): Promise<{ detail: OpeningBalanceImportDetail; enqueue: boolean }> {
  const [batch] = await tx<{ status: ImportStatus }[]>`
    SELECT status FROM app.opening_balance_imports
    WHERE id = ${importId}::uuid AND school_id = ${actor.schoolId}::uuid
    FOR UPDATE
  `;
  if (!batch) {
    throw new CodedHttpException(
      404,
      ERROR_CODES.OPENING_BALANCE_IMPORT_NOT_FOUND,
      "Opening balance import not found",
    );
  }
  if (batch.status !== "validated") {
    // A retried confirm of a confirmed import answers with what it did, not an error.
    return { detail: await getOpeningBalanceImport(tx, actor.schoolId, importId), enqueue: false };
  }

  const creatable = await tx<{ id: string; idempotency_key: string }[]>`
    SELECT id, idempotency_key::text AS idempotency_key
    FROM app.opening_balance_import_rows
    WHERE import_id = ${importId}::uuid AND school_id = ${actor.schoolId}::uuid AND action = 'create'
  `;
  const taken = await takenKeys(
    tx,
    actor.schoolId,
    creatable.map((row) => row.idempotency_key),
    importId,
  );
  const nowExisting = creatable.filter((row) => taken.has(row.idempotency_key)).map((r) => r.id);
  if (nowExisting.length > 0) {
    await tx`
      UPDATE app.opening_balance_import_rows SET action = 'exists', updated_at = CURRENT_TIMESTAMP
      WHERE school_id = ${actor.schoolId}::uuid AND id = ANY(${nowExisting}::uuid[])
    `;
  }
  await tx`
    UPDATE app.opening_balance_import_rows SET outcome = 'pending', updated_at = CURRENT_TIMESTAMP
    WHERE import_id = ${importId}::uuid AND school_id = ${actor.schoolId}::uuid AND action = 'create'
  `;
  const pending = creatable.length - nowExisting.length;
  await tx`
    UPDATE app.opening_balance_imports
    SET status = ${pending > 0 ? "queued" : "completed"},
        create_rows = create_rows - ${nowExisting.length},
        exists_rows = exists_rows + ${nowExisting.length},
        confirmed_by = ${actor.userId}::uuid,
        confirmed_at = CURRENT_TIMESTAMP,
        completed_at = CASE WHEN ${pending} = 0 THEN CURRENT_TIMESTAMP ELSE NULL END,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ${importId}::uuid AND school_id = ${actor.schoolId}::uuid
  `;
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "opening_balance_imports",
    targetId: importId,
    oldValues: { status: "validated" },
    newValues: { status: pending > 0 ? "queued" : "completed", rows_to_post: pending },
  });
  return {
    detail: await getOpeningBalanceImport(tx, actor.schoolId, importId),
    enqueue: pending > 0,
  };
}

/** Put a finished import's failed rows back in the queue. */
export async function retryOpeningBalanceImport(
  tx: TransactionSql,
  actor: Actor,
  importId: string,
): Promise<{ detail: OpeningBalanceImportDetail; enqueue: boolean }> {
  const [batch] = await tx<{ status: ImportStatus }[]>`
    SELECT status FROM app.opening_balance_imports
    WHERE id = ${importId}::uuid AND school_id = ${actor.schoolId}::uuid
    FOR UPDATE
  `;
  if (!batch) {
    throw new CodedHttpException(
      404,
      ERROR_CODES.OPENING_BALANCE_IMPORT_NOT_FOUND,
      "Opening balance import not found",
    );
  }
  if (batch.status === "validated") {
    throw new CodedHttpException(
      409,
      ERROR_CODES.OPENING_BALANCE_IMPORT_STATE,
      "Confirm the import before retrying it",
    );
  }
  const reset = await tx`
    UPDATE app.opening_balance_import_rows
    SET outcome = 'pending', error_message = NULL, updated_at = CURRENT_TIMESTAMP
    WHERE import_id = ${importId}::uuid AND school_id = ${actor.schoolId}::uuid AND outcome = 'failed'
  `;
  const [pending] = await tx<{ count: number }[]>`
    SELECT count(*)::int AS count FROM app.opening_balance_import_rows
    WHERE import_id = ${importId}::uuid AND school_id = ${actor.schoolId}::uuid AND outcome = 'pending'
  `;
  const enqueue = (pending?.count ?? 0) > 0;
  if (enqueue) {
    await tx`
      UPDATE app.opening_balance_imports
      SET status = 'queued', failed_count = failed_count - ${reset.count},
          completed_at = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE id = ${importId}::uuid AND school_id = ${actor.schoolId}::uuid
    `;
    await emitAuditLog(tx, {
      action: "update",
      targetTable: "opening_balance_imports",
      targetId: importId,
      newValues: { status: "queued", retried_rows: reset.count },
    });
  }
  return { detail: await getOpeningBalanceImport(tx, actor.schoolId, importId), enqueue };
}

/**
 * One opening balance for one student, entered by hand: a one-row import, confirmed at once. The
 * same balance entered twice is found by its key and not posted again (the row says `exists`).
 */
export async function createManualOpeningBalance(
  database: Database,
  actor: Actor,
  studentId: string,
  body: { amount: number; description?: string | null; original_due_date?: string | null },
): Promise<{ detail: OpeningBalanceImportDetail; enqueue: boolean }> {
  const description = body.description?.trim() ?? "";
  const dueDate = body.original_due_date ?? null;
  const prepared = await withStudentIdentityTx(database, actor.schoolId, async (tx) => {
    const currency = await schoolCurrency(tx, actor.schoolId);
    const [student] = await tx<{ admission_number: string; name: string }[]>`
      SELECT admission_number,
             coalesce(preferred_name, first_name) || ' ' || last_name AS name
      FROM app.students
      WHERE school_id = ${actor.schoolId}::uuid AND id = ${studentId}::uuid
    `;
    if (!student) {
      throw new CodedHttpException(404, ERROR_CODES.RESOURCE_NOT_FOUND, "Student not found");
    }
    const amountMinor = toMinorUnits(body.amount, currency.minorUnit);
    if (amountMinor <= 0n) {
      throw new CodedHttpException(
        400,
        ERROR_CODES.VALIDATION_FAILED,
        "The amount must be positive",
      );
    }
    const key = openingBalanceKey({
      schoolId: actor.schoolId,
      studentId,
      amountMinor,
      currency: currency.code,
      dueDate,
      description,
    });
    const taken = await takenKeys(tx, actor.schoolId, [key]);
    const row: ResolvedOpeningBalanceRow & { action: "create" | "exists" } = {
      line_number: 1,
      admission_number: student.admission_number,
      student_name: student.name,
      amount_text: formatMinorUnits(amountMinor, currency.minorUnit),
      description,
      due_date_text: dueDate ?? "",
      student_id: studentId,
      amount_minor: amountMinor,
      original_due_date: dueDate,
      idempotency_key: key,
      issue: null,
      action: taken.has(key) ? "exists" : "create",
    };
    return { currency, row };
  });

  return withTenantTx(database, actor, async (tx) => {
    const importId = await insertImport(tx, actor, {
      source: "manual",
      fileName: null,
      currencyId: prepared.currency.id,
      rows: [prepared.row],
      confirm: true,
    });
    const enqueue = prepared.row.action === "create";
    if (!enqueue) {
      await tx`
        UPDATE app.opening_balance_imports
        SET status = 'completed', completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = ${importId}::uuid AND school_id = ${actor.schoolId}::uuid
      `;
    }
    await emitAuditLog(tx, {
      action: "insert",
      targetTable: "opening_balance_imports",
      targetId: importId,
      newValues: {
        source: "manual",
        student_id: studentId,
        amount_minor: prepared.row.amount_minor!.toString(),
        currency: prepared.currency.code,
        already_posted: !enqueue,
      },
    });
    return { detail: await getOpeningBalanceImport(tx, actor.schoolId, importId), enqueue };
  });
}

/** Every current student of the school, for the template's rows. Identity columns only. */
export async function templateStudents(
  database: Database,
  schoolId: string,
): Promise<{ id: string; admission_number: string; name: string; status: string }[]> {
  return withStudentIdentityTx(database, schoolId, async (tx) =>
    (await studentsForMatch(tx, schoolId))
      .filter((student) => !["withdrawn", "graduated"].includes(student.status))
      .map(({ id, admission_number, name, status }) => ({ id, admission_number, name, status })),
  );
}
