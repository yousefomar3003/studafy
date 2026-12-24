import { Button, Checkbox, Modal, Select, useToast } from "@studafy/ui";
import { useEffect, useState } from "react";

import { apiErrorDescription } from "../../../lib/api-error";
import { useFormatters, useLocalizedName, useTranslation } from "../../../lib/i18n";

import { useCopyYearSetup, useCopyYearSetupPreview } from "./mutations";

import type { CopyYearSetupResult } from "./mutations";
import type { AcademicYear } from "../../admin/timetable/queries";

export interface CopySetupModalProps {
  /** The planned year to set up; `null` keeps the dialog closed. */
  target: AcademicYear | null;
  /** Every year of the school, newest first; any but the target can be the source. */
  years: readonly AcademicYear[];
  /** After a copy, so the page can show the year's new terms. */
  onCopied?: (yearId: string) => void;
  onClose: () => void;
}

/** The year a principal most likely copies from: the current one, else the latest before the target. */
function defaultSource(target: AcademicYear, years: readonly AcademicYear[]): string | undefined {
  const others = years.filter((year) => year.id !== target.id);
  return (
    others.find((year) => year.status === "active") ??
    others.find((year) => year.starts_on < target.starts_on) ??
    others[0]
  )?.id;
}

/** The counts of a copy (or its dry-run preview) as label/number pairs. */
function Summary({ summary }: { summary: CopyYearSetupResult }) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const rows: [string, number][] = [
    ["termsCreated", summary.terms.created],
    ...(summary.terms.kept > 0 ? [["termsKept", summary.terms.kept] as [string, number]] : []),
    ["sections", summary.grading.sections_created + summary.grading.sections_reused],
    ["subjects", summary.grading.subject_configs],
    ["assessments", summary.grading.assessments],
    ["scales", summary.grading.scales],
    ["programs", summary.grading.grade_programs],
    ["teachers", summary.grading.teacher_assignments],
  ];
  return (
    <>
      <dl className="years-copy__counts">
        {rows.map(([key, value]) => (
          <div key={key}>
            <dt>{t(`principal.years.copySetup.${key}`)}</dt>
            <dd>{formatNumber(value)}</dd>
          </div>
        ))}
      </dl>
      <h3 className="years-copy__subheading">{t("principal.years.copySetup.carriedHeading")}</h3>
      <dl className="years-copy__counts">
        <div>
          <dt>{t("principal.years.copySetup.gradeLevels")}</dt>
          <dd>{formatNumber(summary.carried_over.grade_levels)}</dd>
        </div>
        <div>
          <dt>{t("principal.years.copySetup.recordTemplates")}</dt>
          <dd>{formatNumber(summary.carried_over.record_templates)}</dd>
        </div>
      </dl>
      {summary.warnings.length > 0 ? (
        <>
          <h3 className="years-copy__subheading">
            {t("principal.years.copySetup.warningsHeading")}
          </h3>
          <ul>
            {summary.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}

/**
 * "Copy last year's setup" for a planned year: pick the source year, choose whether teachers come
 * along, see what the API says would be copied (a dry run, so the numbers are the real ones), then
 * copy and see what was. The year stays planned; starting it is the separate rollover.
 */
export function CopySetupModal({ target, years, onCopied, onClose }: CopySetupModalProps) {
  const { t } = useTranslation();
  const localName = useLocalizedName();
  const { show } = useToast();
  const [sourceId, setSourceId] = useState<string>();
  const [includeTeachers, setIncludeTeachers] = useState(true);
  const [result, setResult] = useState<CopyYearSetupResult | null>(null);
  const copy = useCopyYearSetup();

  useEffect(() => {
    if (!target) return;
    setSourceId(defaultSource(target, years));
    setIncludeTeachers(true);
    setResult(null);
    // Only when the dialog opens for a year, not each time the year list refetches.
  }, [target]);

  const input =
    target && sourceId && result === null
      ? { yearId: target.id, sourceYearId: sourceId, includeTeacherAssignments: includeTeachers }
      : null;
  const preview = useCopyYearSetupPreview(input);

  function confirm() {
    if (!input || !target) return;
    copy.mutate(input, {
      onSuccess: (copied) => {
        setResult(copied);
        onCopied?.(target.id);
        show({
          variant: "success",
          title: t("principal.years.copySetup.done", {
            name: localName(target.name, target.name_ar),
          }),
        });
      },
      onError: (error) =>
        show({
          variant: "error",
          title: t("principal.years.copySetup.failed"),
          description: apiErrorDescription(error, t),
        }),
    });
  }

  const sources = years.filter((year) => year.id !== target?.id);

  return (
    <Modal
      open={target !== null}
      onClose={onClose}
      title={t("principal.years.copySetup.title", {
        name: localName(target?.name, target?.name_ar),
      })}
    >
      <Modal.Body>
        <div className="sections-form">
          {result ? (
            <section aria-labelledby="years-copy-result">
              <h3 id="years-copy-result" className="years-copy__subheading">
                {t("principal.years.copySetup.resultHeading")}
              </h3>
              <Summary summary={result} />
              <p>{t("principal.years.copySetup.nextStep")}</p>
            </section>
          ) : (
            <>
              <p>
                {t("principal.years.copySetup.intro", {
                  name: localName(target?.name, target?.name_ar),
                })}
              </p>
              <Select
                label={t("principal.years.copySetup.source")}
                options={sources.map((year) => ({
                  value: year.id,
                  label: localName(year.name, year.name_ar),
                }))}
                value={sourceId}
                onChange={setSourceId}
              />
              <Checkbox
                label={t("principal.years.copySetup.includeTeachers")}
                checked={includeTeachers}
                onChange={(event) => setIncludeTeachers(event.target.checked)}
              />
              <section aria-labelledby="years-copy-preview" aria-busy={preview.isFetching}>
                <h3 id="years-copy-preview" className="years-copy__subheading">
                  {t("principal.years.copySetup.previewHeading")}
                </h3>
                {preview.isError ? (
                  <p role="alert">
                    {t("principal.years.copySetup.previewFailed")}
                    {": "}
                    {apiErrorDescription(preview.error, t)}
                  </p>
                ) : preview.data ? (
                  <Summary summary={preview.data} />
                ) : input ? (
                  <p>{t("principal.years.copySetup.previewLoading")}</p>
                ) : null}
              </section>
            </>
          )}
        </div>
      </Modal.Body>
      <Modal.Footer>
        {result ? (
          <Button type="button" onClick={onClose}>
            {t("principal.years.copySetup.close")}
          </Button>
        ) : (
          <>
            <Button type="button" variant="tertiary" onClick={onClose}>
              {t("principal.common.cancel")}
            </Button>
            <Button
              type="button"
              loading={copy.isPending}
              disabled={!preview.data || preview.isFetching}
              onClick={confirm}
            >
              {t("principal.years.copySetup.confirm")}
            </Button>
          </>
        )}
      </Modal.Footer>
    </Modal>
  );
}
