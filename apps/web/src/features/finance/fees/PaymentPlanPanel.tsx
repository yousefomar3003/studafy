import { ApiError } from "@studafy/api-client";
import { Button, Card, Input, useToast } from "@studafy/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../../../lib/api";
import { useTranslation } from "../../../lib/i18n";

import type { FeeStructure } from "./queries";
import type { StudentIdentity } from "../students/FinanceStudentPicker";
import type { FormEvent } from "react";

const MIN_DUE_DATES = 2;
const MAX_DUE_DATES = 12;

export interface PaymentPlanPanelProps {
  structure: FeeStructure;
}

/** Today in the browser's own calendar, as `YYYY-MM-DD` (what a date input holds). */
function localToday(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * Bills a published fee structure's students in installments: an invoice batch with
 * `installment_due_dates` (`POST /api/finance/invoices/batches`, `billing:update`). Each student
 * gets one invoice whose ERPNext payment schedule has a row per due date, the total split evenly;
 * the rows then show as installments on the student's account, the overdue list and the dashboard.
 * The plan applies when the invoice is raised: a student already billed for this structure and
 * period keeps their invoice. Only a published structure can be billed, and only for the students
 * saved on it, so the panel says so instead of offering a request that would be refused.
 */
export function PaymentPlanPanel({ structure }: PaymentPlanPanelProps) {
  const { t } = useTranslation();
  const { show } = useToast();
  const queryClient = useQueryClient();
  const [periodTitle, setPeriodTitle] = useState(structure.title);
  const [dueDates, setDueDates] = useState<string[]>(["", ""]);
  const [started, setStarted] = useState<{ batchId: string; count: number } | null>(null);

  const students = useQuery({
    queryKey: ["finance", "fee-structures", structure.erpnext_name, "students"],
    queryFn: async () => {
      const { data } = await api.GET("/api/finance/fee-structures/{feeStructureId}/students", {
        params: { path: { feeStructureId: structure.erpnext_name } },
      });
      return (data?.students ?? []) as StudentIdentity[];
    },
  });
  const studentIds = (students.data ?? []).map((student) => student.id);

  const generate = useMutation({
    mutationFn: async () => {
      const { data } = await api.POST("/api/finance/invoices/batches", {
        body: {
          fee_structure_erpnext_name: structure.erpnext_name,
          period_title: periodTitle.trim(),
          installment_due_dates: [...dueDates].sort(),
          target_student_ids: studentIds,
        },
      });
      if (!data) throw new Error("Starting the plan's invoices returned no data.");
      return data;
    },
    onSuccess: (batch) => {
      setStarted({ batchId: batch.id, count: batch.total_count });
      show({
        variant: "success",
        title: t("finance.fees.plan.started", {
          count: batch.total_count,
          installments: dueDates.length,
        }),
      });
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
    },
    onError: (error) =>
      show({
        variant: "error",
        title: t("finance.fees.plan.error"),
        description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
      }),
  });

  const filledDates = dueDates.filter((date) => date !== "");
  const duplicate = new Set(filledDates).size !== filledDates.length;
  const past = filledDates.some((date) => date < localToday());
  const canGenerate =
    structure.erpnext_status === "submitted" &&
    studentIds.length > 0 &&
    periodTitle.trim() !== "" &&
    dueDates.length >= MIN_DUE_DATES &&
    filledDates.length === dueDates.length &&
    !duplicate &&
    !past;

  function setDate(index: number, value: string) {
    setDueDates((dates) => dates.map((date, i) => (i === index ? value : date)));
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (canGenerate) generate.mutate();
  }

  return (
    <div className="fee-builder__plan">
      <Card as="section" aria-label={t("finance.fees.plan.title")}>
        <Card.Body>
          <h2>{t("finance.fees.plan.title")}</h2>
          <p>{t("finance.fees.plan.intro")}</p>

          {structure.erpnext_status !== "submitted" ? (
            <p role="note">{t("finance.fees.plan.notSubmitted")}</p>
          ) : students.isSuccess && studentIds.length === 0 ? (
            <p role="note">{t("finance.fees.plan.noStudents")}</p>
          ) : (
            <form onSubmit={handleSubmit} className="fee-builder__plan-form">
              <p>{t("finance.fees.plan.forStudents", { count: studentIds.length })}</p>
              <Input
                label={t("finance.fees.plan.periodTitle")}
                value={periodTitle}
                onChange={(event) => setPeriodTitle(event.target.value)}
                helperText={t("finance.fees.plan.periodHelper")}
                maxLength={200}
                required
              />
              <fieldset className="fee-builder__plan-dates">
                <legend>{t("finance.fees.plan.dueDates")}</legend>
                {dueDates.map((date, index) => (
                  <div key={index} className="fee-builder__plan-date">
                    <Input
                      type="date"
                      label={t("finance.fees.plan.dueDate", { number: index + 1 })}
                      value={date}
                      min={localToday()}
                      onChange={(event) => setDate(index, event.target.value)}
                      required
                    />
                    {dueDates.length > MIN_DUE_DATES ? (
                      <Button
                        type="button"
                        variant="tertiary"
                        onClick={() => setDueDates((dates) => dates.filter((_, i) => i !== index))}
                      >
                        {t("finance.fees.plan.removeDate")}
                      </Button>
                    ) : null}
                  </div>
                ))}
                {dueDates.length < MAX_DUE_DATES ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setDueDates((dates) => [...dates, ""])}
                  >
                    {t("finance.fees.plan.addDate")}
                  </Button>
                ) : null}
                {duplicate ? (
                  <p className="sf-field__error" role="alert">
                    {t("finance.fees.plan.duplicateDate")}
                  </p>
                ) : null}
                {past ? (
                  <p className="sf-field__error" role="alert">
                    {t("finance.fees.plan.pastDate")}
                  </p>
                ) : null}
              </fieldset>
              <Button type="submit" loading={generate.isPending} disabled={!canGenerate}>
                {t("finance.fees.plan.generate")}
              </Button>
            </form>
          )}

          {started !== null ? (
            <p role="status">
              {t("finance.fees.plan.started", {
                count: started.count,
                installments: dueDates.length,
              })}{" "}
              <Link to={`/portal/finance/invoices/batches/${started.batchId}`}>
                {t("finance.fees.plan.viewBatch")}
              </Link>
            </p>
          ) : null}
        </Card.Body>
      </Card>
    </div>
  );
}
