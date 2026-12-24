import { ApiError } from "@studafy/api-client";
import { Button, Modal, Select, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useLocalizedName, useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { FinancePageHeader, FinanceToolbar, useIsolate, useMoney } from "../shared";

import { FeeStructureForm } from "./FeeStructureForm";
import { feeStructureStatusLabel, feeStructureStatusTone } from "./labels";
import { useCancelFeeStructure, useDeleteFeeStructure } from "./mutations";
import { PaymentPlanPanel } from "./PaymentPlanPanel";
import {
  ACADEMIC_YEARS_KEY,
  fetchAcademicYears,
  fetchFeeStructures,
  feeStructuresQueryKey,
} from "./queries";

import "./fee-structure-builder.css";

import type { AcademicYear, FeeStructure } from "./queries";
import type { SelectOption } from "@studafy/ui";

/**
 * Fee structure builder (`/portal/finance/fees`), gated by `billing:update` — the same permission
 * the gateway routes themselves require (see `apps/api/src/modules/finance/fee-structures/routes.ts`),
 * held by FINANCE and ORG_ADMIN. A year → structure drill-down: pick an academic year to scope the
 * list, select an existing structure to view/edit it, or start a new one. `FeeStructureForm` owns the
 * item composition, validation, and the invoice preview; this page owns which structure is loaded
 * into it. A selected structure also gets its payment plan (`PaymentPlanPanel`): invoices in
 * installments for the students it is for.
 */
export default function FeeStructureBuilderPage() {
  const { t } = useTranslation();
  const isolate = useIsolate();
  const localName = useLocalizedName();
  const { money } = useMoney();
  const [academicYearId, setAcademicYearId] = useState("");
  const [selectedErpnextName, setSelectedErpnextName] = useState<string | null>(null);
  // The structure whose delete (a draft) or cancel (a published one) is awaiting confirmation.
  const [removing, setRemoving] = useState<FeeStructure | null>(null);
  const { show } = useToast();
  const deleteFeeStructure = useDeleteFeeStructure();
  const cancelFeeStructure = useCancelFeeStructure();

  const yearsQuery = useQuery({ queryKey: ACADEMIC_YEARS_KEY, queryFn: fetchAcademicYears });
  const structuresQuery = useQuery({
    queryKey: feeStructuresQueryKey(academicYearId),
    queryFn: () => fetchFeeStructures(academicYearId),
  });

  const years = (yearsQuery.data ?? []) as AcademicYear[];
  const structures = structuresQuery.data ?? [];
  const editing = structures.find((s) => s.erpnext_name === selectedErpnextName) ?? null;

  const yearFilterOptions: SelectOption<string>[] = [
    { value: "", label: t("finance.fees.builder.allYears") },
    ...years.map((year) => ({
      value: year.id,
      label: isolate(localName(year.name, year.name_ar)),
    })),
  ];

  function handleSaved() {
    setSelectedErpnextName(null);
  }

  const removingDraft = removing?.erpnext_status === "draft";
  const removePending = deleteFeeStructure.isPending || cancelFeeStructure.isPending;

  function confirmRemove() {
    if (!removing) return;
    const structure = removing;
    const onError = (err: unknown) =>
      show({
        variant: "error",
        title: removingDraft
          ? t("finance.fees.remove.deleteError")
          : t("finance.fees.remove.cancelError"),
        description: err instanceof ApiError ? (err.detail ?? err.title) : undefined,
      });
    const onSuccess = () => {
      setRemoving(null);
      if (selectedErpnextName === structure.erpnext_name) setSelectedErpnextName(null);
      show({
        variant: "success",
        title: removingDraft
          ? t("finance.fees.remove.deleted", { title: structure.title })
          : t("finance.fees.remove.cancelled", { title: structure.title }),
      });
    };
    if (removingDraft) {
      deleteFeeStructure.mutate(structure.erpnext_name, { onSuccess, onError });
    } else {
      cancelFeeStructure.mutate(structure.erpnext_name, { onSuccess, onError });
    }
  }

  return (
    <>
      <FinancePageHeader
        title={t("finance.fees.builder.title")}
        description={t("finance.fees.builder.intro")}
        helpTo={helpPath("fee-structure")}
        primaryAction={{
          label: t("finance.fees.builder.newStructure"),
          onClick: () => setSelectedErpnextName(null),
        }}
      />

      <FinanceToolbar>
        <Select
          label={t("finance.fees.builder.academicYear")}
          options={yearFilterOptions}
          value={academicYearId}
          onChange={(value) => {
            setAcademicYearId(value);
            setSelectedErpnextName(null);
          }}
        />
      </FinanceToolbar>

      <div className="fee-builder__layout">
        <section className="fee-builder__list" aria-label={t("finance.fees.builder.existing")}>
          {structuresQuery.isPending ? (
            <p>{t("finance.common.loading")}</p>
          ) : structures.length === 0 ? (
            <p className="fee-builder__list-empty">{t("finance.fees.builder.empty")}</p>
          ) : (
            <table className="fee-builder__list-table">
              <caption className="sf-visually-hidden">{t("finance.fees.builder.caption")}</caption>
              <thead>
                <tr>
                  <th scope="col">{t("finance.fees.builder.colTitle")}</th>
                  <th scope="col">{t("finance.fees.builder.colProgram")}</th>
                  <th scope="col">{t("finance.common.total")}</th>
                  <th scope="col">{t("finance.common.status")}</th>
                  <th scope="col">
                    <span className="sf-visually-hidden">{t("finance.fees.remove.column")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {structures.map((structure) => (
                  <tr key={structure.erpnext_name}>
                    <td>
                      <button
                        type="button"
                        className="fee-builder__list-row-button"
                        aria-current={structure.erpnext_name === selectedErpnextName}
                        onClick={() => setSelectedErpnextName(structure.erpnext_name)}
                      >
                        {structure.title}
                      </button>
                    </td>
                    <td>
                      {!structure.program || structure.program === "All Grades"
                        ? t("finance.fees.form.allGrades")
                        : structure.program}
                    </td>
                    <td>{money(structure.total_amount, structure.currency)}</td>
                    <td>
                      <span
                        className="fee-builder__status-pill"
                        data-tone={feeStructureStatusTone(structure.erpnext_status)}
                      >
                        {feeStructureStatusLabel(structure.erpnext_status, t)}
                      </span>
                    </td>
                    <td>
                      {/* A draft is deleted; a published one is cancelled, keeping its invoices. */}
                      {structure.erpnext_status === "draft" ||
                      structure.erpnext_status === "submitted" ? (
                        <Button
                          type="button"
                          variant="danger"
                          aria-label={
                            structure.erpnext_status === "draft"
                              ? t("finance.fees.remove.deleteNamed", { title: structure.title })
                              : t("finance.fees.remove.cancelNamed", { title: structure.title })
                          }
                          onClick={() => setRemoving(structure)}
                        >
                          {structure.erpnext_status === "draft"
                            ? t("finance.fees.remove.delete")
                            : t("finance.fees.remove.cancel")}
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <FeeStructureForm academicYears={years} editing={editing} onSaved={handleSaved} />
      </div>

      {editing ? <PaymentPlanPanel key={editing.erpnext_name} structure={editing} /> : null}

      <Modal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={
          removingDraft
            ? t("finance.fees.remove.deleteTitle", { title: removing?.title ?? "" })
            : t("finance.fees.remove.cancelTitle", { title: removing?.title ?? "" })
        }
        description={
          removingDraft ? t("finance.fees.remove.deleteBody") : t("finance.fees.remove.cancelBody")
        }
      >
        <Modal.Footer>
          <Button type="button" variant="tertiary" onClick={() => setRemoving(null)}>
            {t("finance.fees.remove.keep")}
          </Button>
          <Button type="button" variant="danger" loading={removePending} onClick={confirmRemove}>
            {removingDraft
              ? t("finance.fees.remove.deleteConfirm")
              : t("finance.fees.remove.cancelConfirm")}
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}
