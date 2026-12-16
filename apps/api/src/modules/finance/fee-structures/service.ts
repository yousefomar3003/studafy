/**
 * Fee structure gateway (ST-119).
 *
 * A pass-through, in the strict sense: this module carries requests to ERPNext and answers back.
 * It does not validate amounts, compute totals, decide whether a fee category exists, or enforce
 * currency rules. ERPNext owns all of it, and a second opinion here would drift from the first.
 *
 * What this module *does* own is the three things ERPNext cannot know about:
 *
 *   1. **Which site to talk to** — via the tenant client, whose Host header selects the school.
 *   2. **The identity crosswalk** — ERPNext names documents `FS-2026-0001`; everything local is a
 *      UUID. `app.erpnext_id_mappings` relates them.
 *   3. **The read model** — `app.fee_structure_cache`, so the builder can list and filter without
 *      a round trip per keystroke, and so a list still renders when ERPNext is briefly down.
 *
 * Reads come from the cache. Writes go to ERPNext and then refresh the cache row for the document
 * that was just written, so the caller sees their own change immediately rather than waiting for
 * the webhook. The webhook remains the authority for changes made *in* ERPNext.
 *
 * ## Prerequisites
 *
 * ERPNext refuses a structure whose Program, Academic Year or accounts are missing, and a school
 * cannot create them: it has no way into its ERPNext site. So every write first makes sure they
 * exist (prerequisites.ts): the Academic Year from the Studafy year, the Program from the Studafy
 * grade, each component's Fee Category with the company's income account, and the company's
 * receivable account and cost center on the structure itself.
 *
 * ## Draft, then published
 *
 * A structure is created as an ERPNext draft and stays editable until finance publishes it
 * (`publishFeeStructure`, which submits it: docstatus 1). Only a published structure is billed.
 *
 * ## Deleting and cancelling
 *
 * A draft can be deleted (`deleteFeeStructure`): ERPNext removes the document, and the cache row is
 * kept but marked `deleted` and inactive, so nothing reads it as a live structure. The application
 * has no DELETE on the cache (migration 000062): ERPNext decides that a structure stopped existing
 * and the row says so. A published structure is cancelled instead (`cancelFeeStructure`, docstatus
 * 2), so invoices already made from it keep the structure they name. ERPNext refuses to cancel one
 * that submitted documents still link to, and that refusal is forwarded.
 *
 * ## Version immutability
 *
 * The ticket asks that updates not disturb previously issued invoices. That is ERPNext's own
 * amendment behaviour — a submitted Fee Structure is immutable, and changing it produces a new
 * document while existing Sales Invoices keep pointing at the old one. The correct implementation
 * here is therefore *not* to implement anything: forward the update, and let ERPNext refuse if the
 * document is submitted. Working around that refusal would be the bug.
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { ErpNextError } from "../../../erpnext/client";
import { emitAuditLog } from "../../../middleware/auditEmitter";
import { formatMinorUnits, getCurrencyByCode, toMinorUnits } from "../currency";
import { upsertMapping } from "../id-mappings/service";

import {
  ensureAcademicYear,
  ensureFeeCategories,
  ensureProgram,
  loadAcademicYear,
  loadGradeProgram,
  resolveCompanyAccounts,
} from "./prerequisites";

import type { TenantErpNext } from "../client/tenant-client";
import type { JSONValue, TransactionSql } from "postgres";

const FEE_STRUCTURE_DOCTYPE = "Fee Structure";
const RESOURCE_PATH = "/api/resource/Fee%20Structure";

export interface FeeStructureRow {
  erpnext_name: string;
  school_id: string;
  academic_year_id: string | null;
  program: string | null;
  title: string;
  total_amount: string;
  total_amount_minor: number;
  currency: string;
  currency_minor_unit: number;
  erpnext_status: string;
  is_active: boolean;
  last_synced_at: Date;
}

export interface ListFeeStructuresParams {
  academic_year_id?: string;
  program?: string;
  limit: number;
  offset: number;
}

export interface FeeComponentInput {
  fee_category: string;
  amount: number;
  description?: string;
}

export interface UpsertFeeStructureParams {
  title?: string;
  academic_year_id?: string;
  /** The Studafy grade the structure is for; its name is the ERPNext Program. */
  grade_level_id?: string | null;
  /** An ERPNext Program name, for callers that predate grades; a grade wins over it. */
  program?: string;
  currency?: string;
  components?: FeeComponentInput[];
}

// ---------------------------------------------------------------------------
// Error translation
// ---------------------------------------------------------------------------

/**
 * Turn an ErpNextError into the app's RFC 9457 envelope.
 *
 * 4xx keeps ERPNext's own message, because that message is the product: the Fee Structure Builder
 * shows it to the user, in their language, exactly as ERPNext phrased it. 5xx and transport
 * failures do not — they get a canonical code and no upstream detail, matching the app's rule that
 * a 5xx never carries `detail`.
 */
function translateErpNextError(error: unknown): never {
  if (!(error instanceof ErpNextError)) throw error;

  if (error.kind === "circuit_open") {
    throw new CodedHttpException(
      503,
      ERROR_CODES.ERPNEXT_CIRCUIT_OPEN,
      "ERPNext is unreachable; requests are paused while it recovers",
    );
  }
  if (error.kind === "timeout") {
    throw new CodedHttpException(
      504,
      ERROR_CODES.ERPNEXT_TIMEOUT,
      "ERPNext did not respond in time",
    );
  }
  if (error.kind === "network") {
    throw new CodedHttpException(503, ERROR_CODES.ERPNEXT_UNAVAILABLE, "ERPNext is unreachable");
  }

  if (error.status === 404) {
    throw new CodedHttpException(
      404,
      ERROR_CODES.FEE_STRUCTURE_NOT_FOUND,
      "Fee structure not found",
    );
  }
  if (error.status >= 500) {
    throw new CodedHttpException(503, ERROR_CODES.ERPNEXT_UNAVAILABLE, "ERPNext is unreachable");
  }

  // 4xx: ERPNext's verdict, forwarded intact. Its message has already been scrubbed of any
  // credential echo by the client.
  throw new CodedHttpException(
    error.status === 429 ? 429 : 400,
    error.status === 429 ? ERROR_CODES.RATE_LIMIT_EXCEEDED : ERROR_CODES.VALIDATION_FAILED,
    error.message,
  );
}

// ---------------------------------------------------------------------------
// Cache projection
// ---------------------------------------------------------------------------

const CACHE_COLUMNS = `
  fsc.erpnext_docname AS erpnext_name,
  fsc.school_id,
  fsc.academic_year_id,
  fsc.program_erpnext_name AS program,
  fsc.title,
  fsc.total_amount_minor,
  fsc.erpnext_status,
  fsc.is_active,
  fsc.last_synced_at,
  c.code AS currency,
  c.minor_unit AS currency_minor_unit
`;

function parseCacheRow(row: Record<string, unknown>): FeeStructureRow {
  const minorUnit = row.currency_minor_unit as number;
  const minor = BigInt(row.total_amount_minor as string | number);

  return {
    erpnext_name: row.erpnext_name as string,
    school_id: row.school_id as string,
    academic_year_id: row.academic_year_id as string | null,
    program: row.program as string | null,
    title: row.title as string,
    total_amount: formatMinorUnits(minor, minorUnit),
    total_amount_minor: Number(minor),
    currency: row.currency as string,
    currency_minor_unit: minorUnit,
    erpnext_status: row.erpnext_status as string,
    is_active: row.is_active as boolean,
    last_synced_at: row.last_synced_at as Date,
  };
}

interface ErpNextFeeStructureDoc {
  name?: string;
  program?: string | null;
  total_amount?: number | string | null;
  currency?: string | null;
  docstatus?: number | null;
  disabled?: number | boolean | null;
}

/** The cache status of a draft deleted from ERPNext: hidden everywhere, kept for the record. */
export const DELETED_STATUS = "deleted";

/** ERPNext docstatus: 0 draft, 1 submitted, 2 cancelled. */
function statusFromDocstatus(docstatus: number | null | undefined): string {
  if (docstatus === 1) return "submitted";
  if (docstatus === 2) return "cancelled";
  return "draft";
}

/**
 * Write the cache row for a document ERPNext just confirmed, and record the crosswalk.
 *
 * Keyed on `(school_id, erpnext_docname)` — the unique constraint from migration 000061 — so a
 * re-sync updates in place. `last_synced_at` is set from the database clock rather than the
 * application's, so cache freshness is comparable across API tasks.
 */
async function projectToCache(
  tx: TransactionSql,
  schoolId: string,
  doc: ErpNextFeeStructureDoc,
  params: { title: string; academicYearId: string | null; currency?: string },
): Promise<FeeStructureRow> {
  const erpnextName = doc.name;
  if (!erpnextName) {
    throw new CodedHttpException(
      502,
      ERROR_CODES.ERPNEXT_UNAVAILABLE,
      "ERPNext returned a fee structure with no document name",
    );
  }

  // ERPNext's Fee Structure has no currency of its own (it bills in the company's): the one the
  // school priced it in is kept here, and invoices are raised in it.
  const currencyCode = (doc.currency ?? params.currency ?? "JOD").toUpperCase();
  const currency = await getCurrencyByCode(tx, currencyCode);
  if (!currency) {
    throw new CodedHttpException(
      502,
      ERROR_CODES.ERPNEXT_UNAVAILABLE,
      `ERPNext returned an unknown currency: ${currencyCode}`,
    );
  }

  const totalAmount = Number(doc.total_amount ?? 0);
  const totalMinor = toMinorUnits(totalAmount, currency.minorUnit);
  const isActive = !(doc.disabled === 1 || doc.disabled === true);

  const [row] = await tx<Record<string, unknown>[]>`
    INSERT INTO app.fee_structure_cache (
      school_id, academic_year_id, program_erpnext_name, currency_id,
      erpnext_docname, erpnext_status, title, total_amount_minor, is_active,
      erpnext_payload, last_synced_at
    ) VALUES (
      ${schoolId}::uuid,
      ${params.academicYearId}::uuid,
      ${doc.program ?? null},
      ${currency.id}::uuid,
      ${erpnextName},
      ${statusFromDocstatus(doc.docstatus)},
      ${params.title},
      ${totalMinor.toString()}::bigint,
      ${isActive},
      ${tx.json(doc as unknown as JSONValue)}::jsonb,
      CURRENT_TIMESTAMP
    )
    ON CONFLICT (school_id, erpnext_docname) DO UPDATE
      SET academic_year_id     = EXCLUDED.academic_year_id,
          program_erpnext_name = EXCLUDED.program_erpnext_name,
          currency_id          = EXCLUDED.currency_id,
          erpnext_status       = EXCLUDED.erpnext_status,
          title                = EXCLUDED.title,
          total_amount_minor   = EXCLUDED.total_amount_minor,
          is_active            = EXCLUDED.is_active,
          erpnext_payload      = EXCLUDED.erpnext_payload,
          last_synced_at       = EXCLUDED.last_synced_at,
          updated_at           = CURRENT_TIMESTAMP
    RETURNING id
  `;

  // The crosswalk keys on a local UUID; the cache row's id is the local identity of an
  // ERPNext-owned document, which is exactly what the mapping is for.
  await upsertMapping(tx, schoolId, "fee_structure", row!.id as string, erpnextName);

  const [projected] = await tx<Record<string, unknown>[]>`
    SELECT ${tx.unsafe(CACHE_COLUMNS)}
    FROM app.fee_structure_cache AS fsc
    JOIN app.currencies AS c ON c.id = fsc.currency_id
    WHERE fsc.school_id = ${schoolId}::uuid AND fsc.erpnext_docname = ${erpnextName}
  `;

  return parseCacheRow(projected!);
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

export async function listFeeStructures(
  tx: TransactionSql,
  schoolId: string,
  params: ListFeeStructuresParams,
): Promise<{ rows: FeeStructureRow[]; total: number }> {
  const yearFilter = params.academic_year_id
    ? tx` AND fsc.academic_year_id = ${params.academic_year_id}::uuid`
    : tx``;
  const programFilter = params.program
    ? tx` AND fsc.program_erpnext_name = ${params.program}`
    : tx``;

  const [rows, [count]] = await Promise.all([
    tx<Record<string, unknown>[]>`
      SELECT ${tx.unsafe(CACHE_COLUMNS)}
      FROM app.fee_structure_cache AS fsc
      JOIN app.currencies AS c ON c.id = fsc.currency_id
      WHERE fsc.school_id = ${schoolId}::uuid
        AND fsc.erpnext_status <> ${DELETED_STATUS}${yearFilter}${programFilter}
      ORDER BY fsc.last_synced_at DESC, fsc.erpnext_docname
      LIMIT ${params.limit} OFFSET ${params.offset}
    `,
    tx<{ total: number }[]>`
      SELECT count(*)::int AS total
      FROM app.fee_structure_cache AS fsc
      WHERE fsc.school_id = ${schoolId}::uuid
        AND fsc.erpnext_status <> ${DELETED_STATUS}${yearFilter}${programFilter}
    `,
  ]);

  return { rows: rows.map(parseCacheRow), total: count?.total ?? 0 };
}

// ---------------------------------------------------------------------------
// Write
// ---------------------------------------------------------------------------

function toErpNextComponents(components: FeeComponentInput[]): Record<string, unknown>[] {
  return components.map((component) => ({
    fees_category: component.fee_category.trim(),
    amount: component.amount,
    description: component.description ?? undefined,
  }));
}

/** The cached row of a structure, or undefined when this school never synced it. */
async function readCachedRow(
  tx: TransactionSql,
  schoolId: string,
  erpnextName: string,
): Promise<FeeStructureRow | undefined> {
  const [row] = await tx<Record<string, unknown>[]>`
    SELECT ${tx.unsafe(CACHE_COLUMNS)}
    FROM app.fee_structure_cache AS fsc
    JOIN app.currencies AS c ON c.id = fsc.currency_id
    WHERE fsc.school_id = ${schoolId}::uuid AND fsc.erpnext_docname = ${erpnextName}
  `;
  return row ? parseCacheRow(row) : undefined;
}

/**
 * The ERPNext fields a structure write carries for what the caller asked to set, after making sure
 * the records they name exist (see prerequisites.ts). On create every field is set; on update only
 * those the caller sent.
 */
async function prepareStructureFields(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  params: UpsertFeeStructureParams,
  mode: "create" | "update",
  acceptLanguage?: string,
): Promise<{ payload: Record<string, unknown>; academicYearId: string | null }> {
  const options = { acceptLanguage };
  const payload: Record<string, unknown> = {};
  let academicYearId: string | null = null;

  // Read before any ERPNext write, so a refusal here (no such year or grade) writes nothing.
  const year =
    mode === "create" || params.academic_year_id !== undefined
      ? await loadAcademicYear(tx, schoolId, params.academic_year_id)
      : null;
  const program =
    params.grade_level_id !== undefined
      ? await loadGradeProgram(tx, schoolId, params.grade_level_id)
      : params.program?.trim() ||
        (mode === "create" ? await loadGradeProgram(tx, schoolId, null) : null);

  try {
    const accounts = await resolveCompanyAccounts(erpnext, options);
    if (mode === "create") {
      payload.company = accounts.company;
      if (accounts.receivableAccount) payload.receivable_account = accounts.receivableAccount;
      if (accounts.costCenter) payload.cost_center = accounts.costCenter;
    }
    if (year) {
      payload.academic_year = await ensureAcademicYear(erpnext, year, options);
      academicYearId = year.id;
    }
    if (program) {
      payload.program = await ensureProgram(erpnext, program, options);
    }
    if (params.components !== undefined) {
      await ensureFeeCategories(
        erpnext,
        params.components.map((component) => component.fee_category),
        accounts,
        options,
      );
      payload.components = toErpNextComponents(params.components);
    }
  } catch (error) {
    translateErpNextError(error);
  }

  return { payload, academicYearId };
}

export async function createFeeStructure(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  params: UpsertFeeStructureParams & { title: string; components: FeeComponentInput[] },
  acceptLanguage?: string,
): Promise<FeeStructureRow> {
  const { payload, academicYearId } = await prepareStructureFields(
    tx,
    erpnext,
    schoolId,
    params,
    "create",
    acceptLanguage,
  );
  // custom_school_id is what the webhook path reads back to attribute an event to a tenant; a
  // document created without it would round-trip as orphaned.
  payload.custom_school_id = schoolId;

  let doc: ErpNextFeeStructureDoc;
  try {
    const response = await erpnext.post<{ data: ErpNextFeeStructureDoc }>(RESOURCE_PATH, payload, {
      acceptLanguage,
    });
    doc = response.data.data;
  } catch (error) {
    translateErpNextError(error);
  }

  const row = await projectToCache(tx, schoolId, doc, {
    title: params.title,
    academicYearId,
    currency: params.currency,
  });

  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "fee_structure_cache",
    targetId: schoolId,
    newValues: {
      erpnext_doctype: FEE_STRUCTURE_DOCTYPE,
      erpnext_name: row.erpnext_name,
      title: row.title,
      total_amount_minor: row.total_amount_minor,
      currency: row.currency,
    },
  });

  return row;
}

export async function updateFeeStructure(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  erpnextName: string,
  params: UpsertFeeStructureParams,
  acceptLanguage?: string,
): Promise<FeeStructureRow> {
  const previous = await readCachedRow(tx, schoolId, erpnextName);

  const { payload, academicYearId } = await prepareStructureFields(
    tx,
    erpnext,
    schoolId,
    params,
    "update",
    acceptLanguage,
  );

  let doc: ErpNextFeeStructureDoc;
  try {
    // PUT on the resource path. A submitted document will be refused by ERPNext, and that refusal
    // is forwarded rather than worked around — see the note at the head of this file.
    const response = await erpnext.put<{ data: ErpNextFeeStructureDoc }>(
      `${RESOURCE_PATH}/${encodeURIComponent(erpnextName)}`,
      payload,
      { acceptLanguage },
    );
    doc = response.data.data;
  } catch (error) {
    translateErpNextError(error);
  }

  const row = await projectToCache(tx, schoolId, doc, {
    title: params.title ?? previous?.title ?? doc.name ?? erpnextName,
    academicYearId: academicYearId ?? previous?.academic_year_id ?? null,
    currency: params.currency ?? previous?.currency,
  });

  await emitAuditLog(tx, {
    action: "update",
    targetTable: "fee_structure_cache",
    targetId: schoolId,
    // Never null: app.audit_logs' ck_audit_logs_payload requires an 'update' to carry both sides.
    // A missing cache row is itself the fact worth recording — it means this school had never
    // synced the document before the edit.
    oldValues: previous
      ? {
          erpnext_name: previous.erpnext_name,
          title: previous.title,
          total_amount_minor: previous.total_amount_minor,
          currency: previous.currency,
          erpnext_status: previous.erpnext_status,
        }
      : { erpnext_name: erpnextName, cached: false },
    newValues: {
      erpnext_name: row.erpnext_name,
      title: row.title,
      total_amount_minor: row.total_amount_minor,
      currency: row.currency,
      erpnext_status: row.erpnext_status,
    },
  });

  return row;
}

/**
 * Publish a draft structure: submit it in ERPNext (docstatus 1), after which it can be billed and
 * no longer edited. Publishing one that is already published is a no-op that answers the row as it
 * is, so a double click or a retry is harmless.
 */
export async function publishFeeStructure(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  erpnextName: string,
  acceptLanguage?: string,
): Promise<FeeStructureRow> {
  const previous = await readCachedRow(tx, schoolId, erpnextName);
  if (!previous) {
    throw new CodedHttpException(
      404,
      ERROR_CODES.FEE_STRUCTURE_NOT_FOUND,
      "Fee structure not found",
    );
  }
  if (previous.erpnext_status === "submitted") return previous;

  let doc: ErpNextFeeStructureDoc;
  try {
    const path = `${RESOURCE_PATH}/${encodeURIComponent(erpnextName)}`;
    const current = await erpnext.get<{ data: ErpNextFeeStructureDoc }>(path, { acceptLanguage });
    doc = current.data.data;
    if (doc.docstatus === 0) {
      const response = await erpnext.put<{ data: ErpNextFeeStructureDoc }>(
        path,
        { docstatus: 1 },
        { acceptLanguage },
      );
      doc = response.data.data;
    }
  } catch (error) {
    translateErpNextError(error);
  }

  const row = await projectToCache(tx, schoolId, doc, {
    title: previous.title,
    academicYearId: previous.academic_year_id,
    currency: previous.currency,
  });

  await emitAuditLog(tx, {
    action: "update",
    targetTable: "fee_structure_cache",
    targetId: schoolId,
    oldValues: { erpnext_name: previous.erpnext_name, erpnext_status: previous.erpnext_status },
    newValues: { erpnext_name: row.erpnext_name, erpnext_status: row.erpnext_status },
  });

  return row;
}

/** The cached row of a structure the school can still act on: 404 when unknown or deleted. */
async function requireLiveRow(
  tx: TransactionSql,
  schoolId: string,
  erpnextName: string,
): Promise<FeeStructureRow> {
  const row = await readCachedRow(tx, schoolId, erpnextName);
  if (!row || row.erpnext_status === DELETED_STATUS) {
    throw new CodedHttpException(
      404,
      ERROR_CODES.FEE_STRUCTURE_NOT_FOUND,
      "Fee structure not found",
    );
  }
  return row;
}

/**
 * Delete a draft structure: ERPNext removes the document, the cache row is marked deleted and
 * inactive (see the note at the head of this file) and the students it was limited to are let go.
 * A published structure is refused: it is cancelled instead. A document ERPNext no longer has is
 * already gone, so the delete still completes locally.
 */
export async function deleteFeeStructure(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  erpnextName: string,
  acceptLanguage?: string,
): Promise<void> {
  const previous = await requireLiveRow(tx, schoolId, erpnextName);
  if (previous.erpnext_status !== "draft") {
    throw new CodedHttpException(
      409,
      ERROR_CODES.FEE_STRUCTURE_INVALID_STATE,
      "Only a draft fee structure can be deleted; cancel a published one instead",
    );
  }

  try {
    await erpnext.delete(`${RESOURCE_PATH}/${encodeURIComponent(erpnextName)}`, {
      acceptLanguage,
    });
  } catch (error) {
    if (!(error instanceof ErpNextError && error.status === 404)) translateErpNextError(error);
  }

  await tx`
    UPDATE app.fee_structure_cache
    SET erpnext_status = ${DELETED_STATUS},
        is_active = false,
        last_synced_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP
    WHERE school_id = ${schoolId}::uuid AND erpnext_docname = ${erpnextName}
  `;
  await tx`
    DELETE FROM app.fee_structure_students
    WHERE school_id = ${schoolId}::uuid AND fee_structure_erpnext_name = ${erpnextName}
  `;

  await emitAuditLog(tx, {
    action: "delete",
    targetTable: "fee_structure_cache",
    targetId: schoolId,
    oldValues: {
      erpnext_doctype: FEE_STRUCTURE_DOCTYPE,
      erpnext_name: previous.erpnext_name,
      title: previous.title,
      total_amount_minor: previous.total_amount_minor,
      currency: previous.currency,
      erpnext_status: previous.erpnext_status,
    },
  });
}

/**
 * Cancel a published structure: ERPNext cancels it (docstatus 2), so it can no longer be billed,
 * while invoices already made from it keep naming it. A draft is refused (it is deleted instead);
 * cancelling one already cancelled answers it unchanged.
 */
export async function cancelFeeStructure(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  erpnextName: string,
  acceptLanguage?: string,
): Promise<FeeStructureRow> {
  const previous = await requireLiveRow(tx, schoolId, erpnextName);
  if (previous.erpnext_status === "cancelled") return previous;
  if (previous.erpnext_status !== "submitted") {
    throw new CodedHttpException(
      409,
      ERROR_CODES.FEE_STRUCTURE_INVALID_STATE,
      "Only a published fee structure can be cancelled; delete a draft instead",
    );
  }

  let doc: ErpNextFeeStructureDoc;
  try {
    const path = `${RESOURCE_PATH}/${encodeURIComponent(erpnextName)}`;
    const current = await erpnext.get<{ data: ErpNextFeeStructureDoc }>(path, { acceptLanguage });
    doc = current.data.data;
    if (doc.docstatus === 1) {
      const response = await erpnext.put<{ data: ErpNextFeeStructureDoc }>(
        path,
        { docstatus: 2 },
        { acceptLanguage },
      );
      doc = response.data.data;
    }
  } catch (error) {
    translateErpNextError(error);
  }

  const row = await projectToCache(tx, schoolId, doc, {
    title: previous.title,
    academicYearId: previous.academic_year_id,
    currency: previous.currency,
  });

  await emitAuditLog(tx, {
    action: "update",
    targetTable: "fee_structure_cache",
    targetId: schoolId,
    oldValues: { erpnext_name: previous.erpnext_name, erpnext_status: previous.erpnext_status },
    newValues: { erpnext_name: row.erpnext_name, erpnext_status: row.erpnext_status },
  });

  return row;
}
