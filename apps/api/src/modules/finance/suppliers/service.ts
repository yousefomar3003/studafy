/**
 * The school's suppliers: ERPNext Suppliers, created, renamed and disabled from Studafy (000309).
 *
 * A supplier bill (an expense booked as an ERPNext Purchase Invoice) names an ERPNext Supplier.
 * Schools never sign in to ERPNext, so without this they could not add the bus company, the
 * stationery shop or the cleaning contractor they pay. ERPNext stays the record: every list is read
 * from it, and app.supplier_cache keeps one row per Supplier seen, so each has a stable Studafy id
 * the audit log and the edit endpoint use. Names may be Arabic; the tax number (Jordan: الرقم
 * الضريبي) is optional.
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { ErpNextError } from "../../../erpnext/client";
import { emitAuditLog } from "../../../middleware/auditEmitter";
import { getDoc, listDocs, resourcePath } from "../banking/erpnext";
import { translateErpNextError } from "../erpnext-errors";

import type { Logger } from "../../../logger";
import type { TenantErpNext } from "../client/tenant-client";
import type { TransactionSql } from "postgres";

export interface SupplierRow {
  id: string;
  erpnext_name: string;
  supplier_name: string;
  tax_id: string | null;
  disabled: boolean;
}

export interface CreateSupplierParams {
  supplier_name: string;
  tax_id?: string | null;
}

export interface UpdateSupplierParams {
  supplier_name?: string;
  tax_id?: string | null;
  disabled?: boolean;
}

interface ErpNextSupplier {
  name: string;
  supplier_name: string | null;
  tax_id?: string | null;
  disabled?: number;
}

const SUPPLIER_FIELDS = ["name", "supplier_name", "tax_id", "disabled"] as const;

/** More than a school has; the form lists them all. */
const LIST_LIMIT = 2000;

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Frappe refuses a write the user's roles do not allow with 403 and exc_type PermissionError. For a
 * Supplier that means the site's integration user lacks Purchase Master Manager: sites provisioned
 * before 000309 need infra/erpnext/seed/provision.py's `set_integration_key` run again.
 */
function isPermissionError(error: unknown): error is ErpNextError {
  if (!(error instanceof ErpNextError) || error.kind !== "http") return false;
  const excType = (error.data as { exc_type?: unknown } | null | undefined)?.exc_type;
  return excType === "PermissionError" || error.status === 403;
}

/** A Supplier insert or update, with ERPNext's permission refusal told apart from the rest. */
async function writeSupplier<T>(
  write: () => Promise<{ data: { data: T } }>,
  context: { schoolId: string; action: "create" | "update"; log?: Logger | undefined },
): Promise<T> {
  try {
    return (await write()).data.data;
  } catch (error) {
    if (isPermissionError(error)) {
      context.log?.warn(
        { school_id: context.schoolId, action: context.action, erpnext_status: error.status },
        "ERPNext refused a Supplier write: the site's integration user lacks the Purchase " +
          "Master Manager role; re-run provision.py set_integration_key on the site",
      );
      throw new CodedHttpException(
        503,
        ERROR_CODES.ERPNEXT_SETUP_OUTDATED,
        "The school's ERPNext site does not let Studafy write Suppliers (role missing)",
        { localized: true },
      );
    }
    translateErpNextError(error);
  }
}

function supplierNotFound(): CodedHttpException {
  return new CodedHttpException(404, ERROR_CODES.RESOURCE_NOT_FOUND, "Supplier not found");
}

/** Writes ERPNext's view of these Suppliers into the cache; returns their rows by docname. */
async function project(
  tx: TransactionSql,
  schoolId: string,
  suppliers: readonly ErpNextSupplier[],
  createdBy: string | null = null,
): Promise<Map<string, SupplierRow>> {
  if (suppliers.length === 0) return new Map();
  const names = suppliers.map((supplier) => supplier.name);
  const labels = suppliers.map((supplier) => clean(supplier.supplier_name) ?? supplier.name);
  const taxIds = suppliers.map((supplier) => clean(supplier.tax_id));
  // As text: postgres.js does not serialize a boolean array.
  const disabled = suppliers.map((supplier) => String(Boolean(supplier.disabled)));
  const rows = await tx<SupplierRow[]>`
    INSERT INTO app.supplier_cache (
      school_id, erpnext_name, supplier_name, tax_id, disabled, created_by, last_synced_at
    )
    SELECT ${schoolId}::uuid, s.erpnext_name, left(s.supplier_name, 140), left(s.tax_id, 40),
           s.disabled::boolean, ${createdBy}::uuid, CURRENT_TIMESTAMP
    FROM unnest(
      ${names}::text[], ${labels}::text[], ${taxIds}::text[], ${disabled}::text[]
    ) AS s(erpnext_name, supplier_name, tax_id, disabled)
    ON CONFLICT (school_id, erpnext_name) DO UPDATE
      SET supplier_name = EXCLUDED.supplier_name,
          tax_id = EXCLUDED.tax_id,
          disabled = EXCLUDED.disabled,
          last_synced_at = EXCLUDED.last_synced_at,
          updated_at = CURRENT_TIMESTAMP
    RETURNING id, erpnext_name, supplier_name, tax_id, disabled
  `;
  return new Map(rows.map((row) => [row.erpnext_name, row]));
}

/**
 * The school's suppliers, read from ERPNext (the record) and mirrored into the cache. Disabled ones
 * only when asked: a bill cannot be raised against them.
 */
export async function listSuppliers(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  options: { includeDisabled: boolean },
  acceptLanguage?: string,
): Promise<SupplierRow[]> {
  const suppliers = await listDocs<ErpNextSupplier>(
    erpnext,
    "Supplier",
    SUPPLIER_FIELDS,
    options.includeDisabled ? [] : [["disabled", "=", 0]],
    { limit: LIST_LIMIT, orderBy: "supplier_name asc", acceptLanguage },
  );
  const rows = await project(tx, schoolId, suppliers);
  return suppliers
    .map((supplier) => rows.get(supplier.name))
    .filter((row): row is SupplierRow => row !== undefined);
}

/** The supplier group a new Supplier joins: the one Buying Settings names, if any. */
async function defaultSupplierGroup(
  erpnext: TenantErpNext,
  acceptLanguage?: string,
): Promise<string | null> {
  try {
    const settings = await getDoc<{ supplier_group?: string | null }>(
      erpnext,
      "Buying Settings",
      "Buying Settings",
      acceptLanguage,
    );
    return settings?.supplier_group || null;
  } catch {
    // Without it ERPNext applies its own default, or names what it needs.
    return null;
  }
}

export async function createSupplier(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  userId: string,
  params: CreateSupplierParams,
  acceptLanguage?: string,
  log?: Logger,
): Promise<SupplierRow> {
  const supplierName = params.supplier_name.trim();
  const taxId = clean(params.tax_id);

  // ERPNext names a Supplier after its name, so the same name twice would fail there, or (with a
  // naming series) make a second supplier nobody can tell apart in the form.
  const [existing] = await listDocs<{ name: string }>(
    erpnext,
    "Supplier",
    ["name"],
    [["supplier_name", "=", supplierName]],
    { limit: 1, acceptLanguage },
  );
  if (existing) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_DUPLICATE_ENTRY,
      "A supplier with this name already exists",
    );
  }

  const group = await defaultSupplierGroup(erpnext, acceptLanguage);
  const created = await writeSupplier(
    () =>
      erpnext.post<{ data: ErpNextSupplier }>(
        resourcePath("Supplier"),
        {
          supplier_name: supplierName,
          supplier_type: "Company",
          ...(group ? { supplier_group: group } : {}),
          ...(taxId ? { tax_id: taxId } : {}),
        },
        { acceptLanguage },
      ),
    { schoolId, action: "create", log },
  );
  if (!created?.name) {
    throw new CodedHttpException(
      502,
      ERROR_CODES.ERPNEXT_UNAVAILABLE,
      "ERPNext returned a supplier with no name",
    );
  }

  const rows = await project(
    tx,
    schoolId,
    [
      {
        name: created.name,
        supplier_name: created.supplier_name ?? supplierName,
        tax_id: created.tax_id ?? taxId,
        disabled: created.disabled ?? 0,
      },
    ],
    userId,
  );
  const row = rows.get(created.name)!;
  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "supplier_cache",
    targetId: row.id,
    newValues: {
      erpnext_name: row.erpnext_name,
      supplier_name: row.supplier_name,
      tax_id: row.tax_id,
    },
  });
  return row;
}

/** Rename a supplier, change its tax number, or disable (or enable) it, in ERPNext and the cache. */
export async function updateSupplier(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  supplierId: string,
  params: UpdateSupplierParams,
  acceptLanguage?: string,
  log?: Logger,
): Promise<SupplierRow> {
  const [before] = await tx<SupplierRow[]>`
    SELECT id, erpnext_name, supplier_name, tax_id, disabled
    FROM app.supplier_cache
    WHERE school_id = ${schoolId}::uuid AND id = ${supplierId}::uuid
  `;
  if (!before) throw supplierNotFound();

  const changes: Record<string, unknown> = {};
  const supplierName = params.supplier_name?.trim();
  if (supplierName !== undefined && supplierName !== before.supplier_name) {
    changes.supplier_name = supplierName;
  }
  if (params.tax_id !== undefined && clean(params.tax_id) !== before.tax_id) {
    // ERPNext clears a field sent empty.
    changes.tax_id = clean(params.tax_id) ?? "";
  }
  if (params.disabled !== undefined && params.disabled !== before.disabled) {
    changes.disabled = params.disabled ? 1 : 0;
  }
  if (Object.keys(changes).length === 0) return before;

  if (changes.supplier_name !== undefined) {
    const [taken] = await listDocs<{ name: string }>(
      erpnext,
      "Supplier",
      ["name"],
      [
        ["supplier_name", "=", changes.supplier_name],
        ["name", "!=", before.erpnext_name],
      ],
      { limit: 1, acceptLanguage },
    );
    if (taken) {
      throw new CodedHttpException(
        409,
        ERROR_CODES.CONFLICT_DUPLICATE_ENTRY,
        "A supplier with this name already exists",
      );
    }
  }

  // The docname stays: bills already raised keep pointing at the same Supplier.
  const updated = await writeSupplier(
    () =>
      erpnext.put<{ data: ErpNextSupplier }>(
        resourcePath("Supplier", before.erpnext_name),
        changes,
        { acceptLanguage },
      ),
    { schoolId, action: "update", log },
  );
  // ERPNext's answer where it gave one, else what was asked for, else what was there.
  const expected = {
    supplier_name: (changes.supplier_name as string | undefined) ?? before.supplier_name,
    tax_id: changes.tax_id === undefined ? before.tax_id : clean(changes.tax_id as string),
    disabled: changes.disabled === undefined ? before.disabled : changes.disabled === 1,
  };
  const rows = await project(tx, schoolId, [
    {
      name: before.erpnext_name,
      supplier_name: updated?.supplier_name ?? expected.supplier_name,
      tax_id: updated?.tax_id !== undefined ? updated.tax_id : expected.tax_id,
      disabled: updated?.disabled ?? (expected.disabled ? 1 : 0),
    },
  ]);
  const row = rows.get(before.erpnext_name)!;

  const oldValues: Record<string, unknown> = {};
  const newValues: Record<string, unknown> = {};
  for (const key of ["supplier_name", "tax_id", "disabled"] as const) {
    if (before[key] !== row[key]) {
      oldValues[key] = before[key];
      newValues[key] = row[key];
    }
  }
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "supplier_cache",
    targetId: row.id,
    oldValues,
    newValues,
  });
  return row;
}
