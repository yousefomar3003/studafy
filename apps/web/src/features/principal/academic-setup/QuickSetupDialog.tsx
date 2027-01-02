import { JORDAN_PRIVATE_SCHOOL, localize } from "@studafy/grading-engine";
import { Button, Checkbox, Input, Modal } from "@studafy/ui";
import { useState } from "react";

import { useFormatters, useLocalizedName, useTranslation } from "../../../lib/i18n";

import { Badge } from "./components";
import { problemMessage } from "./errors";
import { useApplyQuickSetup, usePreviewQuickSetup } from "./mutations";

import type { SetupContext } from "./context";
import type { QuickSetupBody, QuickSetupPlan } from "./mutations";
import type { QuickSetupGrade, SchoolQuickSetup, TemplateLocale } from "@studafy/grading-engine";

const SETUP: SchoolQuickSetup = JORDAN_PRIVATE_SCHOOL;
const MAX_SECTIONS = 12;

/**
 * "Quick setup": the grades the school picks with their sections, two
 * semesters, each grade's subjects, the assessment weights and the grading scale, in one action.
 * Choose, preview, then create: nothing is written before the school confirms, and the API only
 * adds what is missing, so what the school already set up is never changed. Opened from the
 * overview, beside the curriculum templates, and as the first step of the setup checklist.
 */
export function QuickSetupDialog({ ctx, onClose }: { ctx: SetupContext; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const localName = useLocalizedName();
  const locale: TemplateLocale = i18n.language.startsWith("ar") ? "ar" : "en";
  const preview = usePreviewQuickSetup();
  const apply = useApplyQuickSetup();
  // Every grade with one section, until the school changes them. No subject is ticked: a school's
  // subjects are the ones it chooses.
  const [sections, setSections] = useState<Record<string, number>>(() =>
    Object.fromEntries(SETUP.grades.map((grade) => [grade.key, 1])),
  );
  const [chosenGrades, setChosenGrades] = useState<string[]>(() =>
    SETUP.grades.map((grade) => grade.key),
  );
  const [chosenSubjects, setChosenSubjects] = useState<string[]>([]);
  const [plan, setPlan] = useState<QuickSetupPlan | null>(null);

  const body: QuickSetupBody = {
    setup_id: SETUP.id,
    grades: SETUP.grades
      .filter((grade) => chosenGrades.includes(grade.key))
      .map((grade) => ({ key: grade.key, sections: sections[grade.key] ?? 0 })),
    subjects: chosenSubjects,
  };
  const error = plan ? apply.error : preview.error;
  const toggle = (list: string[], key: string, checked: boolean) =>
    checked ? [...list, key] : list.filter((item) => item !== key);

  return (
    <Modal
      open
      size="wide"
      onClose={onClose}
      title={t("academicGrading.quickSetup.title", {
        year: localName(ctx.year.name, ctx.year.name_ar),
      })}
      description={localize(SETUP.description, locale)}
    >
      <Modal.Body>
        {plan ? (
          <QuickSetupPlanView plan={plan} />
        ) : (
          <div className="ag-form">
            <fieldset className="ag-fieldset">
              <legend>{t("academicGrading.quickSetup.grades")}</legend>
              <p className="ag-muted">{t("academicGrading.quickSetup.gradesHelp")}</p>
              <ul className="ag-quick-grades">
                {SETUP.grades.map((grade) => {
                  const name = localize(grade.name, locale);
                  const chosen = chosenGrades.includes(grade.key);
                  return (
                    <li key={grade.key} className="ag-quick-grades__row">
                      <Checkbox
                        label={name}
                        checked={chosen}
                        onChange={(event) =>
                          setChosenGrades((prev) => toggle(prev, grade.key, event.target.checked))
                        }
                      />
                      <Input
                        label={t("academicGrading.quickSetup.sectionsFor", { grade: name })}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={MAX_SECTIONS}
                        step={1}
                        disabled={!chosen}
                        value={String(sections[grade.key] ?? 0)}
                        onChange={(event) =>
                          setSections((prev) => ({
                            ...prev,
                            [grade.key]: clampSections(event.target.value),
                          }))
                        }
                      />
                    </li>
                  );
                })}
              </ul>
            </fieldset>

            <fieldset className="ag-fieldset">
              <legend>{t("academicGrading.quickSetup.subjects")}</legend>
              <p className="ag-muted">{t("academicGrading.quickSetup.subjectsHelp")}</p>
              {SETUP.subjects.map((subject) => (
                <Checkbox
                  key={subject.key}
                  label={t("academicGrading.quickSetup.subjectLabel", {
                    name: localize(subject.name, locale),
                    grades: gradeSpan(subject.grades, locale),
                  })}
                  checked={chosenSubjects.includes(subject.key)}
                  onChange={(event) =>
                    setChosenSubjects((prev) => toggle(prev, subject.key, event.target.checked))
                  }
                />
              ))}
              <p className="ag-muted">{t("academicGrading.quickSetup.religionHelp")}</p>
            </fieldset>

            <GradingSummary locale={locale} />
            <p className="ag-muted">{t("academicGrading.quickSetup.safety")}</p>
          </div>
        )}
        {error ? (
          <p className="ag-error" role="alert">
            {problemMessage(error, t)}
          </p>
        ) : null}
      </Modal.Body>
      <Modal.Footer>
        {plan?.applied ? (
          <Button type="button" onClick={onClose}>
            {t("academicGrading.common.done")}
          </Button>
        ) : plan ? (
          <>
            <Button type="button" variant="tertiary" onClick={() => setPlan(null)}>
              {t("academicGrading.templates.back")}
            </Button>
            <Button
              type="button"
              loading={apply.isPending}
              disabled={nothingToCreate(plan)}
              onClick={() => apply.mutate({ yearId: ctx.year.id, body }, { onSuccess: setPlan })}
            >
              {t("academicGrading.quickSetup.create")}
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="tertiary" onClick={onClose}>
              {t("academicGrading.common.cancel")}
            </Button>
            <Button
              type="button"
              loading={preview.isPending}
              disabled={body.grades.length === 0}
              onClick={() => preview.mutate({ yearId: ctx.year.id, body }, { onSuccess: setPlan })}
            >
              {t("academicGrading.templates.preview")}
            </Button>
          </>
        )}
      </Modal.Footer>
    </Modal>
  );
}

function clampSections(value: string): number {
  const parsed = Math.trunc(Number(value));
  return Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), MAX_SECTIONS) : 0;
}

/**
 * "KG1–Grade 8", or "Grade 9–Grade 10, Grade 12" when a subject skips grades: each run of
 * consecutive grades it is studied in.
 */
function gradeSpan(keys: readonly string[], locale: TemplateLocale): string {
  const runs: { first: QuickSetupGrade; last: QuickSetupGrade }[] = [];
  let previousIncluded = false;
  for (const grade of SETUP.grades) {
    const included = keys.includes(grade.key);
    if (included && previousIncluded) runs.at(-1)!.last = grade;
    else if (included) runs.push({ first: grade, last: grade });
    previousIncluded = included;
  }
  return runs
    .map(({ first, last }) =>
      first === last
        ? localize(first.name, locale)
        : `${localize(first.name, locale)}–${localize(last.name, locale)}`,
    )
    .join(locale === "ar" ? "، " : ", ");
}

/** The weights, scale and descriptors the setup gives marked and descriptive grades. */
function GradingSummary({ locale }: { locale: TemplateLocale }) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const { marks, descriptive } = SETUP;
  const categories =
    marks.subject.structure.source === "categories" ? marks.subject.structure.categories : [];
  const span = (descriptiveGrades: boolean) =>
    gradeSpan(
      SETUP.grades.filter((grade) => grade.descriptive === descriptiveGrades).map((g) => g.key),
      locale,
    );
  return (
    <div className="ag-card">
      <h3 className="ag-subheading">{t("academicGrading.quickSetup.grading")}</h3>
      <ul className="ag-list">
        <li>
          {t("academicGrading.quickSetup.marks", {
            grades: span(false),
            pass: formatNumber(marks.subject.passPercentage),
          })}{" "}
          {categories
            .map((category) =>
              t("academicGrading.templates.category", {
                name: localize(category.name, locale),
                weight: formatNumber(category.weight ?? 0),
              }),
            )
            .join(" · ")}
        </li>
        <li>{t("academicGrading.quickSetup.yearMark")}</li>
        <li>
          {t("academicGrading.quickSetup.descriptive", {
            grades: span(true),
            descriptors: (descriptive.descriptors ?? [])
              .map((descriptor) => localize(descriptor.label, locale))
              .join(" · "),
          })}
        </li>
      </ul>
      <p className="ag-muted">{t("academicGrading.quickSetup.editable")}</p>
    </div>
  );
}

function nothingToCreate(plan: QuickSetupPlan): boolean {
  const { totals } = plan;
  return (
    plan.terms.action === "keep" &&
    plan.scale?.action !== "create" &&
    totals.grades + totals.sections + totals.catalog_subjects + totals.grade_subjects === 0 &&
    plan.grades.every((grade) => grade.program === "keep")
  );
}

/** The preview (or, once created, the outcome): per grade, what is new and what is kept. */
function QuickSetupPlanView({ plan }: { plan: QuickSetupPlan }) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const refused = plan.grades.flatMap((grade) =>
    grade.subjects.filter((subject) => subject.action === "error"),
  );
  return (
    <div className="ag-form">
      {plan.applied ? (
        <p role="status">{t("academicGrading.quickSetup.applied", { name: plan.setup_name })}</p>
      ) : nothingToCreate(plan) ? (
        <p className="ag-muted">{t("academicGrading.quickSetup.nothingToCreate")}</p>
      ) : (
        <p>
          {t("academicGrading.quickSetup.totals", {
            grades: formatNumber(plan.totals.grades),
            sections: formatNumber(plan.totals.sections),
            subjects: formatNumber(plan.totals.grade_subjects),
          })}
        </p>
      )}
      {refused.length > 0 ? (
        <p className="ag-error" role="alert">
          {t("academicGrading.quickSetup.refused", { count: refused.length })}
        </p>
      ) : null}
      <ul className="ag-list">
        <li>
          {t(`academicGrading.quickSetup.plan.terms.${plan.terms.action}`, {
            names: plan.terms.names.join(" · "),
          })}
        </li>
        {plan.scale ? (
          <li>
            {t(`academicGrading.quickSetup.plan.scale.${plan.scale.action}`, {
              name: plan.scale.name,
            })}
          </li>
        ) : null}
      </ul>
      {plan.grades.map((grade) => (
        <section key={grade.key} className="ag-card">
          <h3 className="ag-subheading">
            {grade.name}{" "}
            <Badge
              tone={
                grade.action === "create"
                  ? "success"
                  : grade.action === "archived"
                    ? "warning"
                    : "neutral"
              }
            >
              {t(`academicGrading.quickSetup.plan.grade.${grade.action}`)}
            </Badge>{" "}
            <Badge tone="info">
              {t(`academicGrading.quickSetup.plan.grading.${grade.grading}`)}
            </Badge>
          </h3>
          {grade.action === "archived" ? (
            <p className="ag-muted">{t("academicGrading.quickSetup.plan.archivedHelp")}</p>
          ) : (
            <ul className="ag-list">
              <li>{t(`academicGrading.quickSetup.plan.program.${grade.program}`)}</li>
              <li>
                {grade.sections.create.length > 0
                  ? t("academicGrading.quickSetup.plan.sections.create", {
                      names: grade.sections.create.join(" · "),
                    })
                  : t("academicGrading.quickSetup.plan.sections.none")}
                {grade.sections.existing.length > 0
                  ? ` ${t("academicGrading.quickSetup.plan.sections.existing", {
                      names: grade.sections.existing.join(" · "),
                    })}`
                  : ""}
              </li>
              {grade.subjects.map((subject) => (
                <li key={subject.key}>
                  {subject.name}{" "}
                  <Badge
                    tone={
                      subject.action === "error"
                        ? "warning"
                        : subject.action === "create"
                          ? "success"
                          : "neutral"
                    }
                  >
                    {t(`academicGrading.quickSetup.plan.subject.${subject.action}`)}
                  </Badge>
                  {subject.requirement === "elective" ? (
                    <>
                      {" "}
                      <Badge tone="info">{t("academicGrading.requirement.elective")}</Badge>
                    </>
                  ) : null}
                  {subject.error ? <span className="ag-muted"> — {subject.error}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
