import { Card, Chip, Table } from "@studafy/ui";

import { useFormatters, useTranslation } from "../../../../lib/i18n";

import { STRUCTURE_SHEETS } from "./queries";

import type { StructureImport, StructureImportRow, StructureSheet } from "./queries";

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

/**
 * A structure import's preview (before confirming) or result (after): the counts, then each sheet's
 * rows and what the import does, or did, with them. Shared by the import page and the history's
 * detail page; the actions (confirm, upload another) stay with the page that offers them.
 */
export function StructureImportReview({ record }: { record: StructureImport }) {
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
    <>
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
    </>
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
