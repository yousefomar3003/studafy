import { ApiError } from "@studafy/api-client";
import { ERROR_CODES } from "@studafy/constants";
import { Button, Input, Modal, useToast } from "@studafy/ui";
import { useState } from "react";

import { useTranslation } from "../../../lib/i18n";

import { useCreateSupplier, useUpdateSupplier } from "./mutations";

import type { Supplier } from "./queries";
import type { FormEvent } from "react";

export interface SupplierDialogProps {
  /** The supplier to rename; omitted to add a new one. */
  supplier?: Supplier;
  onClose: () => void;
  /** Called with the saved supplier (a new one's `erpnext_name` is what a bill names). */
  onSaved?: (supplier: Supplier) => void;
}

/**
 * Add a supplier, or rename one / change its tax number. The name may be Arabic; the tax number
 * (Jordan: الرقم الضريبي) is optional. Shared by the suppliers list and the expense form's
 * "Add supplier", so a bill can name a supplier the school has never billed before.
 */
/**
 * What went wrong, for the toast. A school's ERPNext site set up before suppliers existed refuses
 * them until Studafy updates it (ERPNEXT_SETUP_OUTDATED): say so plainly rather than retry.
 */
export function supplierErrorDetail(
  error: unknown,
  t: (key: string) => string,
): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  if (error.code === ERROR_CODES.ERPNEXT_SETUP_OUTDATED)
    return t("finance.suppliers.setupOutdated");
  return error.detail ?? error.title;
}

export function SupplierDialog({ supplier, onClose, onSaved }: SupplierDialogProps) {
  const { t } = useTranslation();
  const { show } = useToast();
  const create = useCreateSupplier();
  const update = useUpdateSupplier();
  const [name, setName] = useState(supplier?.supplier_name ?? "");
  const [taxId, setTaxId] = useState(supplier?.tax_id ?? "");
  const pending = create.isPending || update.isPending;
  const valid = name.trim() !== "";

  function handleError(error: unknown) {
    show({
      variant: "error",
      title: t("finance.suppliers.saveError"),
      description: supplierErrorDetail(error, t),
    });
  }

  function handleSaved(saved: Supplier) {
    show({ variant: "success", title: t("finance.suppliers.savedToast") });
    onSaved?.(saved);
    onClose();
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    // React bubbles a portal's events through its parents: never submit a form it is opened from.
    event.stopPropagation();
    if (!valid || pending) return;
    const body = { supplier_name: name.trim(), tax_id: taxId.trim() || null };
    if (supplier) {
      update.mutate({ id: supplier.id, body }, { onSuccess: handleSaved, onError: handleError });
    } else {
      create.mutate(body, { onSuccess: handleSaved, onError: handleError });
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={supplier ? t("finance.suppliers.editTitle") : t("finance.suppliers.addTitle")}
      description={t("finance.suppliers.dialogIntro")}
    >
      <form onSubmit={handleSubmit}>
        <Modal.Body>
          <Input
            label={t("finance.suppliers.name")}
            helperText={t("finance.suppliers.nameHelp")}
            required
            maxLength={140}
            dir="auto"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Input
            label={t("finance.suppliers.taxId")}
            helperText={t("finance.suppliers.taxIdHelp")}
            maxLength={40}
            dir="ltr"
            value={taxId}
            onChange={(event) => setTaxId(event.target.value)}
          />
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" variant="tertiary" onClick={onClose}>
            {t("finance.suppliers.cancel")}
          </Button>
          <Button type="submit" loading={pending} disabled={!valid}>
            {supplier ? t("finance.suppliers.save") : t("finance.suppliers.add")}
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}
