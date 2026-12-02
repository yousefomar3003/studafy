import { ApiError } from "@studafy/api-client";
import { Button, Card, Chip, Select, Table } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { downloadBlob } from "../../../../lib/csv";
import { useFormatters, useTranslation } from "../../../../lib/i18n";
import { fetchAcademicYears } from "../../timetable/queries";

import {
  confirmStructureImport,
  fetchStructureTemplate,
  STRUCTURE_SHEETS,
  structureSheets,
  uploadStructureImport,
} from "./queries";

import type { StructureImport, StructureImportRow, StructureSheet } from "./queries";
import type { ChangeEvent } from "react";

import "../../students/students.css";
import "./structure-import.css";

const YEARS_KEY = ["structure-import", "academic-years"] as const;

/** Outcome codes the API writes itself; any other outcome text is a rule's own message. */
const OUTCOME_CODES = new Set(["now_exists", "dependency_failed"]);

const ISSUE_CODES: ReadonlySet<string> = new Set<NonNullable<StructureImportRow["issue"]>>([
  "missing_column",
  "missing_value",
  "value_too_long",
  "invalid_order",
  "duplicate_in_file",
  "name_conflict",
  "grade_archived",
  "section_archived",
  "unknown_grade",
  "unknown_section",
  "unknown_subject",
  "subject_not_in_grade",
  "unknown_teacher",
  "teacher_inactive",
  "code_in_use",
]);

function apiErrorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? (error.detail ?? error.title) : fallback;
}

/**
 * School structure import (`/portal/admin/import/structure`): download the Excel template, fill in
 * grades, sections, subjects per grade and who teaches what, upload it, review the preview (every
 * row is to be created, already there and kept, or an error) and confirm. Additive only: nothing
 * the school already has is changed (apps/api/src/modules/imports/structure-import-service.ts).
 *
 * The workbook is read in the browser (lib/xlsx.ts), like the student import: the API receives
 * each sheet as CSV text, never the file.
 */
export default function StructureImportPage() {
  const { t } = useTranslation();
  const [record, setRecord] = useState<StructureImport | null>(null);
  const [yearId, setYearId] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState<"upload" | "confirm" | null>(null);
  // One key per preview, so a retried confirm (a double click, a dropped response) creates nothing.
  const [confirmKey, setConfirmKey] = useState<string>(() => crypto.randomUUID());

  const years = useQuery({ queryKey: YEARS_KEY, queryFn: fetchAcademicYears });
  const yearOptions = useMemo(
    () =>
      (years.data ?? [])
        .filter((year) => year.status === "active" || year.status === "planned")
        .map((year) => ({
          value: year.id,
          label:
            year.status === "active"
              ? t("adminPeople.structureImport.upload.activeYear", { name: year.name })
              : year.name,
        })),
    [years.data, t],
  );
  const chosenYear =
    yearId ??
    years.data?.find((year) => year.status === "active")?.id ??
    yearOptions[0]?.value ??
    null;

  function reset() {
    setRecord(null);
    setBanner(null);
    setConfirmKey(crypto.randomUUID());
  }

  async function handleDownloadTemplate() {
    setBanner(null);
    try {
      downloadBlob("studafy-school-structure.xlsx", await fetchStructureTemplate());
    } catch (error) {
      setBanner(apiErrorMessage(error, t("adminPeople.structureImport.errors.template")));
    }
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0];
    event.target.value = "";
    if (!picked) return;
    setBanner(null);
    let sheets: Partial<Record<StructureSheet, string>>;
    try {
      const { xlsxSheetsToCsv } = await import("../../../../lib/xlsx");
      sheets = structureSheets(xlsxSheetsToCsv(new Uint8Array(await picked.arrayBuffer())));
    } catch (error) {
      const reason = (error as { reason?: string }).reason ?? "not_xlsx";
      setBanner(t(`adminPeople.students.import.page.excelErrors.${reason}`));
      return;
    }
    if (Object.keys(sheets).length === 0) {
      setBanner(t("adminPeople.structureImport.errors.noSheets"));
      return;
    }
    setBusy("upload");
    try {
      setRecord(
        await uploadStructureImport({ fileName: picked.name, academicYearId: chosenYear, sheets }),
      );
      setConfirmKey(crypto.randomUUID());
    } catch (error) {
      setBanner(apiErrorMessage(error, t("adminPeople.structureImport.errors.upload")));
    } finally {
      setBusy(null);
    }
  }

  async function handleConfirm() {
    if (!record) return;
    setBanner(null);
    setBusy("confirm");
    try {
      setRecord(await confirmStructureImport(record.id, confirmKey));
    } catch (error) {
      setBanner(apiErrorMessage(error, t("adminPeople.structureImport.errors.confirm")));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <div className="students-list__header">
        <div>
          <h1>{t("adminPeople.structureImport.title")}</h1>
          <p>{t("adminPeople.structureImport.intro")}</p>
        </div>
        <div className="students-list__header-actions">
          <Link to="/portal/admin/import">{t("adminPeople.structureImport.back")}</Link>
        </div>
      </div>

      {banner ? (
        <p role="alert" className="students-import__banner">
          {banner}
        </p>
      ) : null}

      {record === null ? (
        <Card as="section" aria-label={t("adminPeople.structureImport.upload.region")}>
          <Card.Body>
            <div className="students-import__templates">
              <Button type="button" onClick={() => void handleDownloadTemplate()}>
                {t("adminPeople.structureImport.upload.downloadTemplate")}
              </Button>
            </div>
            <p className="students-import__template-help">
              {t("adminPeople.structureImport.upload.templateHelp")}
            </p>
            {yearOptions.length > 0 ? (
              <div className="structure-import__year">
                <Select
                  label={t("adminPeople.structureImport.upload.year")}
                  options={yearOptions}
                  value={chosenYear ?? undefined}
                  onChange={setYearId}
                  helperText={t("adminPeople.structureImport.upload.yearHelp")}
                />
              </div>
            ) : null}
            <div className="students-import__upload">
              <label className="sf-field__label" htmlFor="structure-file">
                {t("adminPeople.structureImport.upload.fileLabel")}
              </label>
              <input
                id="structure-file"
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(event) => void handleFileChange(event)}
                disabled={busy !== null}
              />
            </div>
            {busy === "upload" ? (
              <p aria-live="polite">{t("adminPeople.structureImport.upload.reading")}</p>
            ) : null}
          </Card.Body>
        </Card>
      ) : (
        <ReviewPanel
          record={record}
          confirming={busy === "confirm"}
          onConfirm={() => void handleConfirm()}
          onReset={reset}
        />
      )}
    </>
  );
}

interface ReviewPanelProps {
  record: StructureImport;
  confirming: boolean;
  onConfirm: () => void;
  onReset: () => void;
}

function ReviewPanel({ record, confirming, onConfirm, onReset }: ReviewPanelProps) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const completed = record.status === "completed";

  const stats = completed
    ? [
        ["created", record.created_rows ?? 0],
        ["skipped", record.skipped_rows ?? 0],
        ["failed", record.failed_rows ?? 0],
        ["kept", record.exists_rows],
      ]
    : [
        ["create", record.create_rows],
        ["kept", record.exists_rows],
        ["errors", record.error_rows],
      ];

  return (
    <div className="students-import__review">
      <Card
        as="section"
        aria-label={t(`adminPeople.structureImport.${completed ? "result" : "preview"}.region`)}
      >
        <Card.Body>
          <p role="status">
            {completed
              ? t("adminPeople.structureImport.result.done", { year: record.academic_year_name })
              : t("adminPeople.structureImport.preview.summary", {
                  year: record.academic_year_name,
                })}
          </p>
          <dl className="students-import__stats">
            {stats.map(([key, value]) => (
              <div key={key}>
                <dt>{t(`adminPeople.structureImport.stats.${key}`)}</dt>
                <dd>{formatNumber(value as number)}</dd>
              </div>
            ))}
          </dl>
          <p>{t("adminPeople.structureImport.preview.neverOverwrites")}</p>
        </Card.Body>
      </Card>

      {STRUCTURE_SHEETS.map((sheet) => (
        <SheetRows
          key={sheet}
          sheet={sheet}
          rows={record.rows.filter((row) => row.sheet === sheet)}
          completed={completed}
        />
      ))}

      <div className="students-import__confirm">
        <div className="students-import__actions">
          {completed ? (
            <Button type="button" onClick={onReset}>
              {t("adminPeople.structureImport.result.importAnother")}
            </Button>
          ) : (
            <>
              <Button
                type="button"
                onClick={onConfirm}
                loading={confirming}
                disabled={record.create_rows === 0}
              >
                {t("adminPeople.structureImport.preview.confirm")}
              </Button>
              <Button type="button" variant="tertiary" onClick={onReset}>
                {t("adminPeople.structureImport.preview.uploadDifferent")}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

interface SheetRowsProps {
  sheet: StructureSheet;
  rows: readonly StructureImportRow[];
  completed: boolean;
}

/** One sheet's rows: what each says, and what the import does (or did) with it. */
function SheetRows({ sheet, rows, completed }: SheetRowsProps) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  if (rows.length === 0) return null;
  const count = (action: StructureImportRow["action"]) =>
    formatNumber(rows.filter((row) => row.action === action).length);
  const title = t(`adminPeople.structureImport.sheets.${sheet}`);

  return (
    // The table is the named region (its caption); the card only frames it.
    <Card as="section">
      <Card.Body>
        <h2 className="structure-import__sheet-title">{title}</h2>
        <p className="structure-import__sheet-counts">
          {t("adminPeople.structureImport.preview.sheetCounts", {
            create: count("create"),
            kept: count("exists"),
            errors: count("error"),
          })}
        </p>
        <Table caption={title} hideCaption>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t("adminPeople.structureImport.columns.line")}</Table.HeaderCell>
              <Table.HeaderCell>{t("adminPeople.structureImport.columns.row")}</Table.HeaderCell>
              <Table.HeaderCell>{t("adminPeople.structureImport.columns.status")}</Table.HeaderCell>
              <Table.HeaderCell>{t("adminPeople.structureImport.columns.note")}</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body columnCount={4}>
            {rows.map((row) => (
              <Table.Row key={`${row.sheet}-${row.line_number}`}>
                <Table.Cell>{formatNumber(row.line_number)}</Table.Cell>
                <Table.Cell>{describeRow(row)}</Table.Cell>
                <Table.Cell>
                  <Chip variant={row.action === "error" ? "outlined" : "filled"}>
                    {completed && row.outcome
                      ? t(`adminPeople.structureImport.outcomes.${row.outcome}`)
                      : t(`adminPeople.structureImport.actions.${row.action}`)}
                  </Chip>
                </Table.Cell>
                <Table.Cell>
                  <RowNote row={row} completed={completed} />
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      </Card.Body>
    </Card>
  );
}

function RowNote({ row, completed }: { row: StructureImportRow; completed: boolean }) {
  const { t } = useTranslation();
  if (completed && row.outcome_issue) {
    if (OUTCOME_CODES.has(row.outcome_issue)) {
      return <>{t(`adminPeople.structureImport.outcomeIssues.${row.outcome_issue}`)}</>;
    }
    // A row that turned into an error since the preview carries its issue code; a create the rules
    // refused carries the rule's own message.
    return (
      <>
        {ISSUE_CODES.has(row.outcome_issue)
          ? t(`adminPeople.structureImport.issues.${row.outcome_issue}`, { columns: "" })
          : row.outcome_issue}
      </>
    );
  }
  if (row.issue) {
    return (
      <>
        {t(`adminPeople.structureImport.issues.${row.issue}`, {
          columns: String(row.parsed.columns ?? ""),
        })}
      </>
    );
  }
  if (row.parsed.adds_co_teacher === true) {
    return <>{t("adminPeople.structureImport.notes.coTeacher")}</>;
  }
  if (row.sheet === "subjects" && row.action === "create" && row.parsed.subject_exists === false) {
    return (
      <>{t("adminPeople.structureImport.notes.newSubject", { code: String(row.parsed.code) })}</>
    );
  }
  return null;
}

/** The row's values as the school typed them, with the teacher's name once matched. */
function describeRow(row: StructureImportRow): string {
  const values = Object.values(row.source).filter((value) => value !== "");
  const teacher = typeof row.parsed.teacher_name === "string" ? row.parsed.teacher_name : null;
  return [...values, ...(teacher ? [`(${teacher})`] : [])].join(" · ");
}
