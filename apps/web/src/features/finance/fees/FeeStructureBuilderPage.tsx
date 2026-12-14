import { Button, Select } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useTranslation } from "../../../lib/i18n";

import { FeeStructureForm } from "./FeeStructureForm";
import { feeStructureStatusLabel, feeStructureStatusTone } from "./labels";
import { PaymentPlanPanel } from "./PaymentPlanPanel";
import {
  ACADEMIC_YEARS_KEY,
  fetchAcademicYears,
  fetchFeeStructures,
  feeStructuresQueryKey,
} from "./queries";

import "./fee-structure-builder.css";

import type { AcademicYear } from "./queries";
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
  const [academicYearId, setAcademicYearId] = useState("");
  const [selectedErpnextName, setSelectedErpnextName] = useState<string | null>(null);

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
    ...years.map((year) => ({ value: year.id, label: year.name })),
  ];

  function handleSaved() {
    setSelectedErpnextName(null);
  }

  return (
    <>
      <div className="fee-builder__header">
        <div>
          <h1>{t("finance.fees.builder.title")}</h1>
          <p>{t("finance.fees.builder.intro")}</p>
        </div>
        <Button variant="secondary" onClick={() => setSelectedErpnextName(null)}>
          {t("finance.fees.builder.newStructure")}
        </Button>
      </div>

      <div className="fee-builder__filter">
        <Select
          label={t("finance.fees.builder.academicYear")}
          options={yearFilterOptions}
          value={academicYearId}
          onChange={(value) => {
            setAcademicYearId(value);
            setSelectedErpnextName(null);
          }}
        />
      </div>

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
                    <td>
                      {structure.total_amount} {structure.currency}
                    </td>
                    <td>
                      <span
                        className="fee-builder__status-pill"
                        data-tone={feeStructureStatusTone(structure.erpnext_status)}
                      >
                        {feeStructureStatusLabel(structure.erpnext_status, t)}
                      </span>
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
    </>
  );
}
