import { ApiError } from "@studafy/api-client";
import { Button, Card, Input, Modal, Select, useToast } from "@studafy/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { api } from "../../../lib/api";
import { useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { fetchFeeStructures } from "../fees/queries";
import {
  FinanceDataGrid,
  FinancePageHeader,
  FinancePager,
  FinanceToolbar,
  useIsolate,
} from "../shared";
import { FinanceStudentPicker } from "../students/FinanceStudentPicker";

import {
  invoiceBatchItemStatusLabel,
  invoiceBatchItemStatusTone,
  invoiceBatchStatusLabel,
  invoiceBatchTargetSummary,
} from "./labels";
import { useCreateInvoiceBatch, usePreflightInvoiceBatch } from "./mutations";
import {
  CLASS_OPTIONS_KEY,
  fetchClassOptions,
  fetchInvoiceBatch,
  fetchInvoiceBatchItemsPage,
  invoiceBatchQueryKey,
  previewInvoiceBatch,
} from "./queries";

import "./invoices.css";

import type {
  ClassOptionGrade,
  CreateInvoiceBatchBody,
  InvoiceBatch,
  InvoiceBatchItem,
  InvoiceBatchItemStatus,
  InvoiceBatchPreflight,
} from "./queries";
import type { FeeStructure } from "../fees/queries";
import type { StudentIdentity } from "../students/FinanceStudentPicker";
import type { DataGridColumn, SelectOption } from "@studafy/ui";
import type { TFunction } from "i18next";
import type { FormEvent } from "react";

function apiErrorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? (error.detail ?? error.title) : fallback;
}

/**
 * Batch invoice generation (`/portal/finance/invoices/batches/new`), gated by `billing:update` —
 * the write gate `POST /api/finance/invoices/batches` itself requires. A small state machine keyed
 * on whether a batch has been created yet: the form (fee structure, period, due date, target), then
 * the progress panel once `useCreateInvoiceBatch` returns a batch id. The target is every enrolled
 * student, chosen grades and/or sections (this school year's placement — tuition is set per grade,
 * and finance cannot read teaching classes), or hand-picked students. `?feeStructure=<erpnext name>` preselects the
 * structure, which is how the fee structure builder's "Bill students" link opens it.
 *
 * Starting a batch first runs its preflight: when some targets belong to no family (no guardian
 * linked), finance is told how many and who, and why it matters; when some of their scholarship
 * awards still wait for the school admin's approval, finance is told those students would be billed
 * without the discount. Each warning links to where it is fixed. Warnings, not a block -- "Generate
 * anyway" starts the batch as it is.
 */
export default function InvoiceBatchPage() {
  const { t } = useTranslation();
  const [batchId, setBatchId] = useState<string | null>(null);

  return (
    <>
      <FinancePageHeader
        title={t("finance.invoices.batch.title")}
        helpTo={helpPath("create-invoice-batch")}
        links={[
          {
            label: t("finance.invoices.list.batchHistory"),
            to: "/portal/finance/invoices/batches",
          },
        ]}
      />

      {batchId ? (
        <BatchProgress batchId={batchId} onReset={() => setBatchId(null)} />
      ) : (
        <BatchForm onCreated={setBatchId} />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Form
// ---------------------------------------------------------------------------

interface BatchFormProps {
  onCreated: (batchId: string) => void;
}

function BatchForm({ onCreated }: BatchFormProps) {
  const { t } = useTranslation();
  const { show } = useToast();
  const createBatch = useCreateInvoiceBatch();
  const preflight = usePreflightInvoiceBatch();
  const [searchParams] = useSearchParams();
  const [warning, setWarning] = useState<{
    body: CreateInvoiceBatchBody;
    result: InvoiceBatchPreflight;
  } | null>(null);

  const feeStructuresQuery = useQuery({
    queryKey: ["finance", "fee-structures", "all"],
    queryFn: () => fetchFeeStructures(""),
  });

  const [feeStructureErpnextName, setFeeStructureErpnextName] = useState(
    searchParams.get("feeStructure") ?? "",
  );
  const [periodTitle, setPeriodTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [targetMode, setTargetMode] = useState<"all" | "grades" | "students">("all");
  const [selectedGradeIds, setSelectedGradeIds] = useState<ReadonlySet<string>>(new Set());
  const [selectedSectionIds, setSelectedSectionIds] = useState<ReadonlySet<string>>(new Set());
  const [selectedStudents, setSelectedStudents] = useState<StudentIdentity[]>([]);

  // A structure tied to particular students (its "Students" in the fee structure builder) bills
  // exactly them by default; finance can still switch the target.
  const assignedStudents = useQuery({
    queryKey: ["finance", "fee-structures", feeStructureErpnextName, "students"],
    queryFn: async () => {
      const { data } = await api.GET("/api/finance/fee-structures/{feeStructureId}/students", {
        params: { path: { feeStructureId: feeStructureErpnextName } },
      });
      return (data?.students ?? []) as StudentIdentity[];
    },
    enabled: feeStructureErpnextName !== "",
  });
  useEffect(() => {
    if (assignedStudents.data && assignedStudents.data.length > 0) {
      setTargetMode("students");
      setSelectedStudents(assignedStudents.data);
    }
  }, [assignedStudents.data]);

  // Only a submitted structure has confirmed components ERPNext will actually invoice against — a
  // draft is still editable and a cancelled one is dead, matching `feeStructureStatusTone`'s own
  // "only draft is editable" note in `../fees/labels.ts`.
  const structures = (feeStructuresQuery.data ?? []).filter(
    (structure: FeeStructure) => structure.erpnext_status === "submitted",
  );
  const structureOptions: SelectOption<string>[] = [
    {
      value: "",
      label: structuresPlaceholder(feeStructuresQuery.isPending, structures.length, t),
    },
    ...structures.map((structure) => ({
      value: structure.erpnext_name,
      label: `${structure.title} (${structure.total_amount} ${structure.currency})`,
    })),
  ];

  const gradeTarget = {
    target_grade_level_ids: selectedGradeIds.size > 0 ? [...selectedGradeIds].sort() : undefined,
    target_section_ids: selectedSectionIds.size > 0 ? [...selectedSectionIds].sort() : undefined,
  };
  const hasGradeTarget = selectedGradeIds.size > 0 || selectedSectionIds.size > 0;

  const canSubmit =
    feeStructureErpnextName !== "" &&
    periodTitle.trim() !== "" &&
    (targetMode === "all" ||
      (targetMode === "grades" && hasGradeTarget) ||
      (targetMode === "students" && selectedStudents.length > 0));

  function showStartError(error: unknown) {
    show({
      variant: "error",
      title: t("finance.invoices.batch.startError"),
      description: apiErrorMessage(error, t("finance.common.checkFormAndRetry")),
    });
  }

  function start(body: CreateInvoiceBatchBody) {
    createBatch.mutate(body, {
      onSuccess: (batch) => {
        setWarning(null);
        onCreated(batch.id);
      },
      onError: showStartError,
    });
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;

    const body: CreateInvoiceBatchBody = {
      fee_structure_erpnext_name: feeStructureErpnextName,
      period_title: periodTitle.trim(),
      due_date: dueDate || undefined,
      ...(targetMode === "grades" ? gradeTarget : {}),
      target_student_ids:
        targetMode === "students" ? selectedStudents.map((student) => student.id) : undefined,
    };

    preflight.mutate(
      {
        target_grade_level_ids: body.target_grade_level_ids,
        target_section_ids: body.target_section_ids,
        target_student_ids: body.target_student_ids,
      },
      {
        onSuccess: (result) => {
          if (needsWarning(result)) setWarning({ body, result });
          else start(body);
        },
        onError: showStartError,
      },
    );
  }

  return (
    <Card as="section" aria-label={t("finance.invoices.batch.formLabel")}>
      <Card.Body>
        <form onSubmit={handleSubmit} className="invoices-batch__form">
          <Select
            label={t("finance.invoices.batch.feeStructure")}
            options={structureOptions}
            value={feeStructureErpnextName}
            onChange={setFeeStructureErpnextName}
            disabled={feeStructuresQuery.isPending}
            required
          />

          <Input
            id="invoice-batch-period"
            label={t("finance.invoices.batch.periodTitle")}
            type="text"
            value={periodTitle}
            onChange={(event) => setPeriodTitle(event.target.value)}
            placeholder={t("finance.invoices.batch.periodPlaceholder")}
            maxLength={200}
            required
          />

          <Input
            id="invoice-batch-due-date"
            label={t("finance.invoices.batch.dueDate")}
            type="date"
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
          />

          <fieldset className="invoices-batch__target">
            <legend className="sf-field__label">{t("finance.invoices.batch.target")}</legend>
            <label className="invoices-batch__target-option">
              <input
                type="radio"
                name="invoice-batch-target-mode"
                checked={targetMode === "all"}
                onChange={() => setTargetMode("all")}
              />
              {t("finance.invoices.batch.targetAll")}
            </label>
            <label className="invoices-batch__target-option">
              <input
                type="radio"
                name="invoice-batch-target-mode"
                checked={targetMode === "grades"}
                onChange={() => setTargetMode("grades")}
              />
              {t("finance.invoices.batch.targetGrades")}
            </label>
            <label className="invoices-batch__target-option">
              <input
                type="radio"
                name="invoice-batch-target-mode"
                checked={targetMode === "students"}
                onChange={() => setTargetMode("students")}
              />
              {t("finance.invoices.batch.targetStudents")}
            </label>

            {targetMode === "grades" ? (
              <GradeSectionPicker
                selectedGradeIds={selectedGradeIds}
                selectedSectionIds={selectedSectionIds}
                onChange={(grades, sections) => {
                  setSelectedGradeIds(grades);
                  setSelectedSectionIds(sections);
                }}
                target={hasGradeTarget ? gradeTarget : null}
              />
            ) : null}

            {targetMode === "students" ? (
              <FinanceStudentPicker
                multiple
                label={t("finance.invoices.batch.students")}
                selected={selectedStudents}
                onChange={setSelectedStudents}
              />
            ) : null}
          </fieldset>

          <div className="invoices-batch__form-actions">
            <Button
              type="submit"
              loading={preflight.isPending || (createBatch.isPending && !warning)}
              disabled={!canSubmit}
            >
              {t("finance.invoices.batch.start")}
            </Button>
          </div>
        </form>
      </Card.Body>

      <PreflightWarning
        warning={warning?.result ?? null}
        starting={createBatch.isPending}
        onCancel={() => setWarning(null)}
        onConfirm={() => warning && start(warning.body)}
      />
    </Card>
  );
}

interface GradeSectionPickerProps {
  selectedGradeIds: ReadonlySet<string>;
  selectedSectionIds: ReadonlySet<string>;
  onChange: (gradeIds: ReadonlySet<string>, sectionIds: ReadonlySet<string>) => void;
  /** The chosen grades and sections as the API takes them; null while nothing is chosen. */
  target: Pick<CreateInvoiceBatchBody, "target_grade_level_ids" | "target_section_ids"> | null;
}

/**
 * This school year's grades, each with its sections (`GET /api/finance/class-options`, which
 * finance can read — teaching classes it cannot). Ticking a grade bills all of its sections, so
 * its sections show ticked and locked; otherwise single sections can be ticked. Below the list,
 * how many students the choice bills, from the same preview the batch runs before it starts.
 */
function GradeSectionPicker({
  selectedGradeIds,
  selectedSectionIds,
  onChange,
  target,
}: GradeSectionPickerProps) {
  const { t, i18n } = useTranslation();
  const arabic = i18n.language.startsWith("ar");
  const nameOf = (item: { name: string; name_ar: string | null }) =>
    (arabic && item.name_ar) || item.name;

  const optionsQuery = useQuery({ queryKey: CLASS_OPTIONS_KEY, queryFn: fetchClassOptions });
  const countQuery = useQuery({
    queryKey: ["finance", "invoices", "batch-preview", target],
    queryFn: () => previewInvoiceBatch(target ?? {}),
    enabled: target !== null,
    placeholderData: keepPreviousData,
  });

  function toggleGrade(grade: ClassOptionGrade) {
    const grades = new Set(selectedGradeIds);
    const sections = new Set(selectedSectionIds);
    if (grades.has(grade.id)) {
      grades.delete(grade.id);
    } else {
      grades.add(grade.id);
      // The whole grade now covers them.
      for (const section of grade.sections) sections.delete(section.id);
    }
    onChange(grades, sections);
  }

  function toggleSection(sectionId: string) {
    const sections = new Set(selectedSectionIds);
    if (sections.has(sectionId)) sections.delete(sectionId);
    else sections.add(sectionId);
    onChange(selectedGradeIds, sections);
  }

  const grades = optionsQuery.data ?? [];

  return (
    <div
      className="invoices-batch__grades"
      role="group"
      aria-label={t("finance.invoices.batch.grades")}
    >
      {optionsQuery.isPending ? (
        <p>{t("finance.invoices.batch.loadingGrades")}</p>
      ) : optionsQuery.isError ? (
        <p role="alert">{t("finance.invoices.batch.gradesError")}</p>
      ) : grades.length === 0 ? (
        <p>{t("finance.invoices.batch.noGrades")}</p>
      ) : (
        <>
          <p className="invoices-batch__grades-hint">{t("finance.invoices.batch.gradesHint")}</p>
          {grades.map((grade) => {
            const gradeName = nameOf(grade);
            const wholeGrade = selectedGradeIds.has(grade.id);
            return (
              <div key={grade.id} className="invoices-batch__grade">
                <label className="invoices-batch__check">
                  <input type="checkbox" checked={wholeGrade} onChange={() => toggleGrade(grade)} />
                  {t("finance.invoices.batch.wholeGrade", { grade: gradeName })}
                </label>
                {grade.sections.length > 0 ? (
                  <div className="invoices-batch__sections">
                    {grade.sections.map((section) => (
                      <label key={section.id} className="invoices-batch__check">
                        <input
                          type="checkbox"
                          aria-label={t("finance.invoices.batch.sectionOf", {
                            grade: gradeName,
                            section: nameOf(section),
                          })}
                          checked={wholeGrade || selectedSectionIds.has(section.id)}
                          disabled={wholeGrade}
                          onChange={() => toggleSection(section.id)}
                        />
                        {nameOf(section)}
                      </label>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </>
      )}
      {target !== null ? (
        <p className="invoices-batch__count" role="status">
          {countQuery.data === undefined
            ? t("finance.invoices.batch.countingStudents")
            : countQuery.data.total_count === 0
              ? t("finance.invoices.batch.billedNone")
              : t("finance.invoices.batch.billedCount", { count: countQuery.data.total_count })}
        </p>
      ) : null}
    </div>
  );
}

/** Whether the preflight found anything finance should see before the batch starts. */
function needsWarning(result: InvoiceBatchPreflight): boolean {
  return result.unlinked_count > 0 || result.pending_scholarship_award_count > 0;
}

interface PreflightWarningProps {
  warning: InvoiceBatchPreflight | null;
  starting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * What finance should know before confirming the batch: who in it has no family, and which
 * students' scholarship awards still wait for the school admin's approval (billed in full if it
 * starts now). Each with why it matters and where it is fixed.
 */
function PreflightWarning({ warning, starting, onCancel, onConfirm }: PreflightWarningProps) {
  const { t } = useTranslation();
  const listed = warning?.unlinked_students ?? [];
  const unlisted = warning ? warning.unlinked_count - listed.length : 0;
  const unlinked = (warning?.unlinked_count ?? 0) > 0;
  const pending = (warning?.pending_scholarship_award_count ?? 0) > 0;

  const title =
    unlinked && pending
      ? t("finance.invoices.batch.preflight.title")
      : pending
        ? t("finance.invoices.batch.pendingScholarships.title")
        : t("finance.invoices.batch.unlinked.title");
  const unlinkedSummary = warning
    ? t("finance.invoices.batch.unlinked.summary", {
        count: warning.unlinked_count,
        total: warning.total_count,
      })
    : undefined;
  const pendingSummary = warning
    ? t("finance.invoices.batch.pendingScholarships.summary", {
        count: warning.pending_scholarship_award_count,
      })
    : undefined;

  return (
    <Modal
      open={warning !== null}
      onClose={onCancel}
      title={title}
      description={unlinked ? unlinkedSummary : pendingSummary}
    >
      <Modal.Body>
        {unlinked ? (
          <section aria-label={t("finance.invoices.batch.unlinked.title")}>
            {pending ? <h3>{t("finance.invoices.batch.unlinked.title")}</h3> : null}
            <p>{t("finance.invoices.batch.unlinked.why")}</p>
            <ul
              className="invoices-batch__unlinked"
              aria-label={t("finance.invoices.batch.unlinked.listLabel")}
            >
              {listed.map((student) => (
                <li key={student.id}>
                  {student.name} <span>{student.admission_number}</span>
                </li>
              ))}
            </ul>
            {unlisted > 0 ? (
              <p>{t("finance.invoices.batch.unlinked.more", { count: unlisted })}</p>
            ) : null}
            <p>
              <Link to="/portal/finance/families/unlinked">
                {t("finance.invoices.batch.unlinked.review")}
              </Link>
            </p>
          </section>
        ) : null}
        {pending ? (
          <section aria-label={t("finance.invoices.batch.pendingScholarships.title")}>
            {unlinked ? (
              <>
                <h3>{t("finance.invoices.batch.pendingScholarships.title")}</h3>
                <p>{pendingSummary}</p>
              </>
            ) : null}
            <p>{t("finance.invoices.batch.pendingScholarships.why")}</p>
            <p>
              <Link to="/portal/finance/scholarships?status=pending_approval">
                {t("finance.invoices.batch.pendingScholarships.review")}
              </Link>
            </p>
          </section>
        ) : null}
      </Modal.Body>
      <Modal.Footer>
        <Button type="button" variant="tertiary" onClick={onCancel}>
          {t("finance.invoices.batch.unlinked.back")}
        </Button>
        <Button type="button" loading={starting} onClick={onConfirm}>
          {t("finance.invoices.batch.unlinked.confirm")}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}

function structuresPlaceholder(isPending: boolean, count: number, t: TFunction): string {
  if (isPending) return t("finance.invoices.batch.loadingStructures");
  if (count === 0) return t("finance.invoices.batch.noStructures");
  return t("finance.invoices.batch.selectStructure");
}

// ---------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------

export interface BatchProgressProps {
  batchId: string;
  /** Offers "Start another batch" once the run is done; omitted on the batch history page. */
  onReset?: () => void;
}

/** Batches still being worked are polled every 3s — this is what keeps a 1,000-student run cheap on
 * the client: the item table is cursor-paginated (20 rows at a time), never one giant list. */
const IN_FLIGHT_STATUSES = new Set<InvoiceBatch["status"]>(["pending", "processing"]);
const POLL_INTERVAL_MS = 3000;

export function BatchProgress({ batchId, onReset }: BatchProgressProps) {
  const { t, i18n } = useTranslation();
  const isolate = useIsolate();
  const [statusFilter, setStatusFilter] = useState<InvoiceBatchItemStatus | "">("");
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [cursorHistory, setCursorHistory] = useState<(string | undefined)[]>([]);

  const batchQuery = useQuery({
    queryKey: invoiceBatchQueryKey(batchId),
    queryFn: () => fetchInvoiceBatch(batchId),
    refetchInterval: (query) =>
      query.state.data && IN_FLIGHT_STATUSES.has(query.state.data.status)
        ? POLL_INTERVAL_MS
        : false,
  });

  const itemsQuery = useQuery({
    queryKey: [...invoiceBatchQueryKey(batchId), "items", statusFilter, cursor],
    queryFn: () => fetchInvoiceBatchItemsPage(batchId, cursor, statusFilter),
    placeholderData: keepPreviousData,
    refetchInterval: () =>
      batchQuery.data && IN_FLIGHT_STATUSES.has(batchQuery.data.status) ? POLL_INTERVAL_MS : false,
  });

  const batch = batchQuery.data;
  const targetSummary = batch
    ? invoiceBatchTargetSummary(batch, t, i18n.language.startsWith("ar"))
    : null;
  const processed = batch
    ? batch.succeeded_count + batch.already_existed_count + batch.failed_count
    : 0;
  const progressPercent =
    batch && batch.total_count > 0 ? Math.round((processed / batch.total_count) * 100) : 0;

  const statusOptions: SelectOption<InvoiceBatchItemStatus | "">[] = [
    { value: "", label: t("finance.common.allStatuses") },
    { value: "pending", label: invoiceBatchItemStatusLabel("pending", t) },
    { value: "succeeded", label: invoiceBatchItemStatusLabel("succeeded", t) },
    { value: "already_existed", label: invoiceBatchItemStatusLabel("already_existed", t) },
    { value: "failed", label: invoiceBatchItemStatusLabel("failed", t) },
  ];

  const columns: DataGridColumn<InvoiceBatchItem>[] = [
    {
      id: "student_name",
      header: t("finance.common.student"),
      renderCell: (row) => row.student_name,
    },
    {
      id: "admission_number",
      header: t("finance.common.admissionNumber"),
      renderCell: (row) => row.admission_number,
    },
    {
      id: "status",
      header: t("finance.common.status"),
      renderCell: (row) => (
        <span className="invoices-status-pill" data-tone={invoiceBatchItemStatusTone(row.status)}>
          {invoiceBatchItemStatusLabel(row.status, t)}
        </span>
      ),
    },
    {
      id: "result",
      header: t("finance.invoices.batch.result"),
      renderCell: (row) => row.erpnext_docname ?? row.error_message ?? "—",
    },
  ];

  return (
    <>
      {batch ? (
        <Card as="section" aria-label={t("finance.invoices.batch.progress")}>
          <Card.Body>
            <p role="status">
              {t("finance.invoices.batch.progressStatus", {
                status: invoiceBatchStatusLabel(batch.status, t),
                period: isolate(batch.period_title),
              })}
            </p>
            {targetSummary ? (
              <p>{t("finance.invoices.history.targetLine", { target: targetSummary })}</p>
            ) : null}
            <dl className="invoices-batch__stats">
              <div>
                <dt>{t("finance.common.total")}</dt>
                <dd>{batch.total_count}</dd>
              </div>
              <div>
                <dt>{invoiceBatchItemStatusLabel("succeeded", t)}</dt>
                <dd>{batch.succeeded_count}</dd>
              </div>
              <div>
                <dt>{invoiceBatchItemStatusLabel("already_existed", t)}</dt>
                <dd>{batch.already_existed_count}</dd>
              </div>
              <div>
                <dt>{invoiceBatchItemStatusLabel("failed", t)}</dt>
                <dd>{batch.failed_count}</dd>
              </div>
            </dl>
            <div
              className="invoices-batch__meter"
              role="progressbar"
              aria-label={t("finance.invoices.batch.generationProgress")}
              aria-valuenow={progressPercent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="invoices-batch__meter-fill"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
            {batch.status === "completed" || batch.status === "failed" ? (
              onReset ? (
                <Button type="button" onClick={onReset}>
                  {t("finance.invoices.batch.startAnother")}
                </Button>
              ) : null
            ) : (
              <p>{t("finance.invoices.batch.longRunning")}</p>
            )}
          </Card.Body>
        </Card>
      ) : (
        <p role="status">{t("finance.common.loading")}</p>
      )}

      <FinanceToolbar>
        <Select
          label={t("finance.invoices.batch.filterByStatus")}
          options={statusOptions}
          value={statusFilter}
          onChange={(value) => {
            setStatusFilter(value);
            setCursor(undefined);
            setCursorHistory([]);
          }}
        />
      </FinanceToolbar>

      <FinanceDataGrid
        caption={t("finance.invoices.batch.resultsCaption")}
        columns={columns}
        rows={itemsQuery.data?.items ?? []}
        getRowId={(row) => row.id}
        getRowLabel={(row) => row.student_name}
        loading={itemsQuery.isPending}
        empty={
          itemsQuery.isError
            ? t("finance.invoices.batch.resultsError")
            : t("finance.invoices.batch.resultsEmpty")
        }
      />

      <FinancePager
        hasPrevious={cursorHistory.length > 0}
        hasNext={Boolean(itemsQuery.data?.next_cursor)}
        onPrevious={() => {
          const next = [...cursorHistory];
          const previous = next.pop();
          setCursorHistory(next);
          setCursor(previous);
        }}
        onNext={() => {
          const nextCursor = itemsQuery.data?.next_cursor;
          if (!nextCursor) return;
          setCursorHistory([...cursorHistory, cursor]);
          setCursor(nextCursor);
        }}
      />
    </>
  );
}
