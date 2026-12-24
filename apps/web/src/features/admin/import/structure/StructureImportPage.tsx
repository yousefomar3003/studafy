import { ApiError } from "@studafy/api-client";
import { Button, Select } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { ImportPage, ImportUploadCard } from "../../../../components/ImportPage";
import { downloadBlob } from "../../../../lib/csv";
import { useLocalizedName, useTranslation } from "../../../../lib/i18n";
import { fetchAcademicYears } from "../../timetable/queries";

import {
  confirmStructureImport,
  fetchStructureTemplate,
  structureSheets,
  uploadStructureImport,
} from "./queries";
import { StructureImportReview } from "./StructureImportReview";

import type { StructureImport, StructureSheet } from "./queries";

import "../../students/students.css";
import "./structure-import.css";

const YEARS_KEY = ["structure-import", "academic-years"] as const;

const XLSX_ACCEPT = ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function apiErrorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? (error.detail ?? error.title) : fallback;
}

/**
 * `?from=sections` (the Grades & sections page's "Import from Excel") points Back there; any other
 * `from`, or none, leaves it on the route's parent, Import data. Only that one value is honoured,
 * so the param can never send anyone to an arbitrary URL.
 */
function backTo(from: string | null): string | undefined {
  return from === "sections" ? "/portal/principal/sections" : undefined;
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
  const localName = useLocalizedName();
  const [searchParams] = useSearchParams();
  const back = backTo(searchParams.get("from"));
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
              ? t("adminPeople.structureImport.upload.activeYear", {
                  name: localName(year.name, year.name_ar),
                })
              : localName(year.name, year.name_ar),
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

  async function handleFile(picked: File) {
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

  const step = record === null ? 1 : record.status === "completed" ? 3 : 2;

  return (
    <ImportPage
      title={t("adminPeople.structureImport.title")}
      intro={t("adminPeople.structureImport.intro")}
      back={back}
      historyTo="/portal/admin/import/structure/history"
      step={step}
      banner={banner}
    >
      {record === null ? (
        <ImportUploadCard
          regionLabel={t("adminPeople.structureImport.upload.region")}
          templates={
            <Button type="button" onClick={() => void handleDownloadTemplate()}>
              {t("adminPeople.structureImport.upload.downloadTemplate")}
            </Button>
          }
          templateHelp={<p>{t("adminPeople.structureImport.upload.templateHelp")}</p>}
          fileLabel={t("adminPeople.structureImport.upload.fileLabel")}
          inputId="structure-file"
          accept={XLSX_ACCEPT}
          onFile={(file) => void handleFile(file)}
          disabled={busy !== null}
          busy={
            busy === "upload" ? (
              <p className="import-page__progress" aria-live="polite">
                {t("adminPeople.structureImport.upload.reading")}
              </p>
            ) : null
          }
        >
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
        </ImportUploadCard>
      ) : (
        <ReviewPanel
          record={record}
          confirming={busy === "confirm"}
          onConfirm={() => void handleConfirm()}
          onReset={reset}
        />
      )}
    </ImportPage>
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
  const completed = record.status === "completed";

  return (
    <div className="students-import__review">
      <StructureImportReview record={record} />

      <div className="students-import__confirm">
        <div className="import-page__actions">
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
