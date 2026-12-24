import { Button, Select, Table, useToast } from "@studafy/ui";
import { useId, useRef, useState } from "react";

import { FileDropZone } from "../../../components/FileDropZone";
import { downloadBlob } from "../../../lib/csv";
import { useFormatters, useLocale, useTranslation } from "../../../lib/i18n";
import { sectionDisplayName, useSections } from "../sections/queries";

import { Badge } from "./components";
import { problemMessage } from "./errors";
import { fetchMarksTemplate, useConfirmMarksImport, useUploadMarksImport } from "./marks-import";
import { useMarkSheet, useSectionGradingSubjects } from "./queries";

import type { SetupContext } from "./context";
import type { MarksImport, MarksImportTarget } from "./marks-import";
import type { TFunction } from "i18next";

const ALL_TERMS = "all";

type Change = MarksImport["students"][number]["changes"][number];

/** A mark as the preview shows it: the number or descriptor, or the status in words. */
function markText(t: TFunction, status: Change["new_status"] | null, text: string | null): string {
  if (status === null) return t("academicGrading.marksImport.preview.none");
  if (status !== "graded") return t(`academicGrading.marksImport.status.${status}`);
  return text ?? "";
}

/**
 * Import marks from Excel (academic setup, for whoever holds grade:update): choose a section,
 * subject and term, download the template (the roster, one column per assessment, the marks already
 * entered), upload it filled in, review every change and every error, and save. Saving goes through
 * the same rules as typing the marks: locked sheets and assessments stay locked.
 */
export function MarksImportTab({ ctx }: { ctx: SetupContext }) {
  const { t, i18n } = useTranslation();
  const { locale } = useLocale();
  const { formatNumber } = useFormatters();
  const { show } = useToast();
  const fileId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const sections = useSections(ctx.year.id);
  const [sectionId, setSectionId] = useState<string | undefined>();
  const [subjectId, setSubjectId] = useState<string | undefined>();
  const [period, setPeriod] = useState<string>(ALL_TERMS);
  const [downloading, setDownloading] = useState(false);
  const [preview, setPreview] = useState<MarksImport | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const subjects = useSectionGradingSubjects(sectionId);
  const sheet = useMarkSheet(sectionId, subjectId);
  const upload = useUploadMarksImport();
  const confirm = useConfirmMarksImport();

  const target: MarksImportTarget | null = sectionId && subjectId ? { sectionId, subjectId } : null;
  const subjectOptions = (subjects.data?.subjects ?? [])
    .filter((subject) => subject.source !== "excluded" && subject.config_id !== null)
    .map((subject) => ({ value: subject.subject_id, label: subject.subject_name }));
  const termsWithAssessments = new Set(
    (sheet.data?.assessments ?? []).map((assessment) => assessment.term_id),
  );
  const periodOptions = [
    { value: ALL_TERMS, label: t("academicGrading.marksImport.allTerms") },
    ...(sheet.data?.terms ?? [])
      .filter((term) => termsWithAssessments.has(term.id))
      .map((term) => ({ value: term.id, label: term.name })),
  ];
  const yearOpen = ctx.status === "active";

  function startOver() {
    setPreview(null);
    setSaved(null);
    upload.reset();
    confirm.reset();
    if (fileInput.current) fileInput.current.value = "";
  }

  async function downloadTemplate() {
    if (!target) return;
    setDownloading(true);
    try {
      const file = await fetchMarksTemplate(
        target,
        period === ALL_TERMS ? null : period,
        locale === "ar" ? "ar" : "en",
      );
      downloadBlob(file.fileName, file.blob);
    } catch (error) {
      show({
        variant: "error",
        title: t("academicGrading.marksImport.downloadFailed"),
        description: problemMessage(error, t),
      });
    } finally {
      setDownloading(false);
    }
  }

  function uploadFile(file: File | undefined) {
    if (!target || !file) return;
    setSaved(null);
    confirm.reset();
    upload.mutate({ target, file }, { onSuccess: setPreview });
  }

  function save() {
    if (!target || !preview) return;
    confirm.mutate(
      { target, importId: preview.id },
      {
        onSuccess: (result) => {
          setPreview(result.import);
          setSaved(result.saved);
          show({
            variant: "success",
            title: t("academicGrading.marksImport.saved", { count: result.saved }),
          });
        },
      },
    );
  }

  const assessmentName = new Map(
    (preview?.assessments ?? []).map((assessment) => [assessment.id, assessment.name]),
  );
  const message = (issue: MarksImport["issues"][number]) =>
    locale === "ar" ? issue.message_ar : issue.message_en;

  return (
    <section className="ag-block" aria-labelledby="ag-marks-import-heading">
      <h2 id="ag-marks-import-heading">{t("academicGrading.marksImport.heading")}</h2>
      <p className="ag-muted">{t("academicGrading.marksImport.help")}</p>
      {!yearOpen && ctx.status ? (
        <p className="ag-muted" role="note">
          {t("academicGrading.marksImport.yearNotOpen")}
        </p>
      ) : null}

      <div className="ag-row ag-grid ag-grid--dense">
        <Select
          label={t("academicGrading.marksImport.section")}
          options={(sections.data ?? []).map((section) => ({
            value: section.id,
            label: sectionDisplayName(section, t, i18n.language),
          }))}
          value={sectionId}
          placeholder={t("academicGrading.marksImport.choose")}
          disabled={sections.isPending}
          onChange={(id) => {
            setSectionId(id);
            setSubjectId(undefined);
            setPeriod(ALL_TERMS);
            startOver();
          }}
        />
        <Select
          label={t("academicGrading.marksImport.subject")}
          options={subjectOptions}
          value={subjectId}
          placeholder={t("academicGrading.marksImport.choose")}
          disabled={!sectionId || subjects.isPending}
          onChange={(id) => {
            setSubjectId(id);
            setPeriod(ALL_TERMS);
            startOver();
          }}
        />
        <Select
          label={t("academicGrading.marksImport.term")}
          options={periodOptions}
          value={period}
          disabled={!target}
          onChange={(value) => {
            setPeriod(value);
            startOver();
          }}
        />
      </div>
      {sheet.isError ? (
        <p className="ag-error" role="alert">
          {problemMessage(sheet.error, t)}
        </p>
      ) : null}

      <ol className="ag-steps">
        <li>
          <p>{t("academicGrading.marksImport.step1")}</p>
          <Button
            type="button"
            variant="secondary"
            loading={downloading}
            disabled={!target || !yearOpen}
            onClick={() => void downloadTemplate()}
          >
            {t("academicGrading.marksImport.download")}
          </Button>
        </li>
        <li>
          <FileDropZone
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onFile={uploadFile}
            disabled={!target || !yearOpen || upload.isPending || confirm.isPending}
          >
            <label className="sf-field__label" htmlFor={fileId}>
              {t("academicGrading.marksImport.step2")}
            </label>
            <input
              id={fileId}
              ref={fileInput}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={!target || !yearOpen || upload.isPending || confirm.isPending}
              onChange={(event) => uploadFile(event.target.files?.[0])}
            />
          </FileDropZone>
          {upload.isPending ? (
            <p className="ag-muted" role="status">
              {t("academicGrading.marksImport.reading")}
            </p>
          ) : null}
          {upload.isError ? (
            <p className="ag-error" role="alert">
              {problemMessage(upload.error, t)}
            </p>
          ) : null}
        </li>
      </ol>

      {preview ? (
        <div className="ag-block" aria-live="polite">
          <h3>{t("academicGrading.marksImport.preview.heading", { file: preview.file_name })}</h3>
          <p>
            {t("academicGrading.marksImport.preview.counts", {
              changes: formatNumber(preview.counts.changes),
              students: formatNumber(preview.counts.students_with_changes),
              unchanged: formatNumber(preview.counts.unchanged),
            })}{" "}
            {preview.counts.errors > 0 ? (
              <Badge tone="danger">
                {t("academicGrading.marksImport.preview.errors", {
                  count: preview.counts.errors,
                })}
              </Badge>
            ) : null}
          </p>
          <p className="ag-muted">{t("academicGrading.marksImport.preview.blankKeeps")}</p>

          {preview.issues.length > 0 ? (
            <Table caption={t("academicGrading.marksImport.preview.issuesCaption")}>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>
                    {t("academicGrading.marksImport.preview.where")}
                  </Table.HeaderCell>
                  <Table.HeaderCell>
                    {t("academicGrading.marksImport.preview.problem")}
                  </Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body columnCount={2}>
                {preview.issues.map((issue, index) => (
                  <Table.Row key={`${issue.code}-${issue.row}-${issue.column ?? ""}-${index}`}>
                    <Table.Cell>
                      {issue.cell ??
                        (issue.row === 1 && issue.column
                          ? t("academicGrading.marksImport.preview.column", {
                              column: issue.column,
                            })
                          : t("academicGrading.marksImport.preview.row", { row: issue.row }))}
                    </Table.Cell>
                    <Table.Cell>{message(issue)}</Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          ) : null}

          {preview.students.length > 0 ? (
            <Table caption={t("academicGrading.marksImport.preview.changesCaption")}>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>
                    {t("academicGrading.marksImport.preview.student")}
                  </Table.HeaderCell>
                  <Table.HeaderCell>
                    {t("academicGrading.marksImport.preview.assessment")}
                  </Table.HeaderCell>
                  <Table.HeaderCell>
                    {t("academicGrading.marksImport.preview.old")}
                  </Table.HeaderCell>
                  <Table.HeaderCell>
                    {t("academicGrading.marksImport.preview.new")}
                  </Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body columnCount={4}>
                {preview.students.flatMap((student) =>
                  student.changes.map((change) => (
                    <Table.Row key={`${student.student_id}-${change.assessment_id}`}>
                      <Table.Cell>{student.name}</Table.Cell>
                      <Table.Cell>{assessmentName.get(change.assessment_id) ?? ""}</Table.Cell>
                      <Table.Cell>{markText(t, change.old_status, change.old_text)}</Table.Cell>
                      <Table.Cell>
                        <strong>{markText(t, change.new_status, change.new_text)}</strong>
                      </Table.Cell>
                    </Table.Row>
                  )),
                )}
              </Table.Body>
            </Table>
          ) : (
            <p className="ag-muted">{t("academicGrading.marksImport.preview.noChanges")}</p>
          )}

          {confirm.isError ? (
            <p className="ag-error" role="alert">
              {problemMessage(confirm.error, t)}
            </p>
          ) : null}
          {saved !== null ? (
            <p role="status">{t("academicGrading.marksImport.saved", { count: saved })}</p>
          ) : null}
          <div className="ag-actions">
            {preview.status === "previewed" ? (
              <Button
                type="button"
                loading={confirm.isPending}
                disabled={!preview.can_confirm}
                onClick={save}
              >
                {t("academicGrading.marksImport.confirm", { count: preview.counts.changes })}
              </Button>
            ) : null}
            <Button type="button" variant="secondary" onClick={startOver}>
              {t("academicGrading.marksImport.startOver")}
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
