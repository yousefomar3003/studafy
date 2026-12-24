import { Button, Modal, Select, useToast } from "@studafy/ui";
import { useEffect, useState } from "react";

import { LinkButton } from "../../../components/LinkButton";
import { apiErrorDescription } from "../../../lib/api-error";
import { localizedName, useFormatters, useLocale, useTranslation } from "../../../lib/i18n";
import { useTermsForYears } from "../school/queries";

import {
  useCopyClasses,
  useCopyClassesPreview,
  useGenerateClasses,
  useGenerateClassesPreview,
} from "./mutations";

import type { CopyClassesResult, GenerateClassesResult } from "./mutations";
import type { AcademicYear, Term } from "../../admin/timetable/queries";
import type { TFunction } from "i18next";

import "../years/years.css";
import "../sections/sections.css";

/** "Grade 5 – A", the sections page's own label; a class with no section shows only its subject. */
function sectionLabel(
  t: TFunction,
  grade: string | null | undefined,
  section: string | null | undefined,
): string | null {
  if (!grade || !section) return null;
  return t("principal.sections.sectionLabel", { grade, section });
}

function Counts({ rows }: { rows: readonly [string, number][] }) {
  const { formatNumber } = useFormatters();
  return (
    <dl className="years-copy__counts">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{formatNumber(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

interface ListItem {
  key: string;
  text: string;
}

function ItemList({ label, items }: { label: string; items: readonly ListItem[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="sections-list" aria-label={label}>
      {items.map((item) => (
        <li key={item.key} className="sections-list__row">
          {item.text}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Create classes from teacher assignments
// ---------------------------------------------------------------------------

export interface GenerateClassesModalProps {
  open: boolean;
  /** The term the page is showing; the classes are created in it. */
  term: Term | undefined;
  /** Lead teacher's name by teacher id, from the page's teacher list. */
  teacherName: (teacherId: string) => string;
  onClose: () => void;
}

function GeneratePreview({
  preview,
  teacherName,
}: {
  preview: GenerateClassesResult;
  teacherName: (teacherId: string) => string;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const subjectIn = (item: GenerateClassesResult["no_teacher"][number]): ListItem => ({
    key: `${item.section_id}:${item.subject_id}`,
    text: t("principal.classes.bulk.subjectInSection", {
      section: sectionLabel(t, item.grade_level_name, item.section_name),
      subject: item.subject_name,
    }),
  });

  return (
    <>
      <Counts
        rows={[
          [t("principal.classes.bulk.toCreate"), preview.counts.to_create],
          [t("principal.classes.bulk.alreadyExist"), preview.counts.already_exist],
          [t("principal.classes.generate.noTeacher"), preview.counts.no_teacher],
          [t("principal.classes.generate.newCourses"), preview.counts.new_courses],
        ]}
      />
      {preview.no_teacher.length > 0 ? (
        <section aria-labelledby="classes-generate-no-teacher" className="sections-notice">
          <h3 id="classes-generate-no-teacher" className="years-copy__subheading">
            {t("principal.classes.generate.noTeacherHeading", {
              count: preview.no_teacher.length,
            })}
          </h3>
          <p>{t("principal.classes.generate.noTeacherHelp")}</p>
          <ItemList
            label={t("principal.classes.generate.noTeacherHeading", {
              count: preview.no_teacher.length,
            })}
            items={preview.no_teacher.map(subjectIn)}
          />
          <LinkButton href="/portal/principal/academic-setup/sections" variant="tertiary">
            {t("principal.classes.generate.assignTeachers")}
          </LinkButton>
        </section>
      ) : null}
      {preview.new_courses.length > 0 ? (
        <p>
          {t("principal.classes.generate.newCoursesHelp", {
            subjects: new Intl.ListFormat(locale, { type: "conjunction" }).format(
              preview.new_courses.map((course) => course.subject_name),
            ),
          })}
        </p>
      ) : null}
      {preview.to_create.length > 0 ? (
        <>
          <h3 className="years-copy__subheading">{t("principal.classes.bulk.listHeading")}</h3>
          <ItemList
            label={t("principal.classes.bulk.listHeading")}
            items={preview.to_create.map((item) => ({
              key: `${item.section_id}:${item.subject_id}`,
              text: t("principal.classes.bulk.classWithTeacher", {
                code: item.code,
                teacher: teacherName(item.lead_teacher_id),
              }),
            }))}
          />
        </>
      ) : (
        <p>{t("principal.classes.generate.nothingToCreate")}</p>
      )}
    </>
  );
}

/**
 * "Create classes from teacher assignments": one class for each subject of each section this term,
 * taught by the teacher assigned in Sections. Opens on a preview (a dry run, so the lists are what
 * the API would really do): how many classes, which subjects have no teacher (no class can be made
 * for them), and which subjects get a new course. Running it again only adds what is missing.
 */
export function GenerateClassesModal({
  open,
  term,
  teacherName,
  onClose,
}: GenerateClassesModalProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { show } = useToast();
  const generate = useGenerateClasses();
  const input = open && term ? { termId: term.id, locale } : null;
  const preview = useGenerateClassesPreview(input);
  const toCreate = preview.data?.counts.to_create ?? 0;

  function confirm() {
    if (!input) return;
    generate.mutate(input, {
      onSuccess: (result) => {
        show({
          variant: "success",
          title: t("principal.classes.bulk.created", { count: result.counts.to_create }),
        });
        onClose();
      },
      onError: (error) =>
        show({
          variant: "error",
          title: t("principal.classes.bulk.failed"),
          description: apiErrorDescription(error, t),
        }),
    });
  }

  return (
    <Modal open={open} onClose={onClose} title={t("principal.classes.generate.title")}>
      <Modal.Body>
        <div className="sections-form">
          <p>
            {t("principal.classes.generate.intro", {
              term: term ? localizedName(locale, term.name, term.name_ar) : "",
            })}
          </p>
          <section aria-labelledby="classes-generate-preview" aria-busy={preview.isFetching}>
            <h3 id="classes-generate-preview" className="years-copy__subheading">
              {t("principal.classes.bulk.previewHeading")}
            </h3>
            {preview.isError ? (
              <p role="alert">
                {t("principal.classes.bulk.previewFailed")}
                {": "}
                {apiErrorDescription(preview.error, t)}
              </p>
            ) : preview.data ? (
              <GeneratePreview preview={preview.data} teacherName={teacherName} />
            ) : (
              <p>{t("principal.classes.bulk.previewLoading")}</p>
            )}
          </section>
        </div>
      </Modal.Body>
      <Modal.Footer>
        <Button type="button" variant="tertiary" onClick={onClose}>
          {t("principal.common.cancel")}
        </Button>
        <Button
          type="button"
          loading={generate.isPending}
          disabled={!preview.data || preview.isFetching || toCreate === 0}
          onClick={confirm}
        >
          {t("principal.classes.bulk.confirm", { count: toCreate })}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Copy from another term
// ---------------------------------------------------------------------------

export interface CopyClassesModalProps {
  open: boolean;
  /** The term the page is showing; classes are copied into it. */
  term: Term | undefined;
  /** Every year of the school; any of their terms but the target can be the source. */
  years: readonly AcademicYear[];
  teacherName: (teacherId: string) => string;
  onClose: () => void;
}

/** The term just before the target (the one a school copies from), else the latest other term. */
function defaultSourceTerm(target: Term, terms: readonly Term[]): Term | undefined {
  const others = [...terms]
    .filter((term) => term.id !== target.id)
    .sort((a, b) => b.starts_on.localeCompare(a.starts_on));
  return others.find((term) => term.starts_on < target.starts_on) ?? others[0];
}

function CopyPreview({
  preview,
  teacherName,
}: {
  preview: CopyClassesResult;
  teacherName: (teacherId: string) => string;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Counts
        rows={[
          [t("principal.classes.bulk.toCreate"), preview.counts.to_create],
          [t("principal.classes.bulk.alreadyExist"), preview.counts.already_exist],
          [t("principal.classes.copy.skipped"), preview.counts.skipped],
        ]}
      />
      {preview.skipped.length > 0 ? (
        <section aria-labelledby="classes-copy-skipped" className="sections-notice">
          <h3 id="classes-copy-skipped" className="years-copy__subheading">
            {t("principal.classes.copy.skippedHeading", { count: preview.skipped.length })}
          </h3>
          <ItemList
            label={t("principal.classes.copy.skippedHeading", { count: preview.skipped.length })}
            items={preview.skipped.map((item) => ({
              key: item.source_class_id,
              text: t("principal.classes.copy.skippedItem", {
                code: item.source_code,
                reason: t(`principal.classes.copy.reason.${item.reason}`),
              }),
            }))}
          />
        </section>
      ) : null}
      {preview.to_create.length > 0 ? (
        <>
          <h3 className="years-copy__subheading">{t("principal.classes.bulk.listHeading")}</h3>
          <ItemList
            label={t("principal.classes.bulk.listHeading")}
            items={preview.to_create.map((item) => ({
              key: item.source_class_id,
              text: t("principal.classes.bulk.classWithTeacher", {
                code: item.code,
                teacher: teacherName(item.lead_teacher_id),
              }),
            }))}
          />
        </>
      ) : (
        <p>{t("principal.classes.copy.nothingToCopy")}</p>
      )}
    </>
  );
}

/**
 * "Copy from another term": pick the term to copy from (by default the one before), see what would
 * be copied (a dry run), then copy. Each class keeps its course, section, lead teacher, room and
 * capacity; between years, sections are matched by grade and name.
 */
export function CopyClassesModal({
  open,
  term,
  years,
  teacherName,
  onClose,
}: CopyClassesModalProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { show } = useToast();
  const copy = useCopyClasses();
  const allTerms = useTermsForYears(open ? years.map((year) => year.id) : []);
  const [sourceId, setSourceId] = useState<string>();

  // Pick the default source once the dialog opens and the terms are in; the user's choice sticks.
  const fallback = term ? defaultSourceTerm(term, allTerms)?.id : undefined;
  useEffect(() => {
    if (!open) setSourceId(undefined);
  }, [open]);
  const chosen = sourceId ?? fallback;

  const input =
    open && term && chosen ? { sourceTermId: chosen, targetTermId: term.id, locale } : null;
  const preview = useCopyClassesPreview(input);
  const toCreate = preview.data?.counts.to_create ?? 0;

  const yearName = new Map(
    years.map((year) => [year.id, localizedName(locale, year.name, year.name_ar)]),
  );
  const sources = [...allTerms]
    .filter((candidate) => candidate.id !== term?.id)
    .sort((a, b) => b.starts_on.localeCompare(a.starts_on))
    .map((candidate) => ({
      value: candidate.id,
      label: t("principal.classes.copy.termOption", {
        year: yearName.get(candidate.academic_year_id) ?? "",
        term: localizedName(locale, candidate.name, candidate.name_ar),
      }),
    }));

  function confirm() {
    if (!input) return;
    copy.mutate(input, {
      onSuccess: (result) => {
        show({
          variant: "success",
          title: t("principal.classes.bulk.created", { count: result.counts.to_create }),
        });
        onClose();
      },
      onError: (error) =>
        show({
          variant: "error",
          title: t("principal.classes.bulk.failed"),
          description: apiErrorDescription(error, t),
        }),
    });
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("principal.classes.copy.title", {
        term: term ? localizedName(locale, term.name, term.name_ar) : "",
      })}
    >
      <Modal.Body>
        <div className="sections-form">
          <p>{t("principal.classes.copy.intro")}</p>
          <Select
            label={t("principal.classes.copy.source")}
            options={sources}
            value={chosen}
            onChange={setSourceId}
            placeholder={t("principal.classes.copy.noSource")}
            disabled={sources.length === 0}
          />
          {chosen ? (
            <section aria-labelledby="classes-copy-preview" aria-busy={preview.isFetching}>
              <h3 id="classes-copy-preview" className="years-copy__subheading">
                {t("principal.classes.bulk.previewHeading")}
              </h3>
              {preview.isError ? (
                <p role="alert">
                  {t("principal.classes.bulk.previewFailed")}
                  {": "}
                  {apiErrorDescription(preview.error, t)}
                </p>
              ) : preview.data ? (
                <CopyPreview preview={preview.data} teacherName={teacherName} />
              ) : (
                <p>{t("principal.classes.bulk.previewLoading")}</p>
              )}
            </section>
          ) : null}
        </div>
      </Modal.Body>
      <Modal.Footer>
        <Button type="button" variant="tertiary" onClick={onClose}>
          {t("principal.common.cancel")}
        </Button>
        <Button
          type="button"
          loading={copy.isPending}
          disabled={!preview.data || preview.isFetching || toCreate === 0}
          onClick={confirm}
        >
          {t("principal.classes.bulk.copyConfirm", { count: toCreate })}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
