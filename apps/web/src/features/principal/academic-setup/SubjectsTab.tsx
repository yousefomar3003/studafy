import { Button, Checkbox, Input, Select, Table, useToast } from "@studafy/ui";
import { useState } from "react";

import { useFormatters, useLocalizedName, useTranslation } from "../../../lib/i18n";
import { useSubjects } from "../school/queries";
import { useGradeLevels } from "../sections/queries";

import { Badge, ConfirmModal, QueryState } from "./components";
import { ROUNDING_MODES } from "./config-form";
import { DescriptorScaleForm } from "./DescriptorScaleForm";
import { DiplomaSettings, defaultDiplomaConfig } from "./diploma";
import { problemMessage } from "./errors";
import { useDeleteSubjectConfig, useSaveGradeProgram } from "./mutations";
import { useGradePrograms, useGradeScales, useGradeSubjectConfigs } from "./queries";
import { SubjectConfigEditor } from "./SubjectConfigEditor";

import type { RoundingMode } from "./config-form";
import type { SetupContext } from "./context";
import type { DiplomaConfig, GradeProgram, GradeScale, SubjectConfig } from "./queries";
import type { EditorTarget } from "./SubjectConfigEditor";

/**
 * Per grade: the grade's policies for the year (default scale, mark approval, supplementary
 * threshold, average rounding) and its default subjects — the grading rules every section of the
 * grade inherits unless it overrides them.
 */
export function SubjectsTab({ ctx }: { ctx: SetupContext }) {
  const { t } = useTranslation();
  const localName = useLocalizedName();
  const grades = useGradeLevels();
  const programs = useGradePrograms(ctx.year.id);
  const scales = useGradeScales(ctx.year.id);
  const [pickedGradeId, setPickedGradeId] = useState<string>();
  const [editor, setEditor] = useState<EditorTarget | null>(null);

  const gradeList = grades.data ?? [];
  const grade = gradeList.find((g) => g.id === pickedGradeId) ?? gradeList[0];
  const program = programs.data?.find((p) => p.grade_level_id === grade?.id);

  if (editor) {
    return <SubjectConfigEditor ctx={ctx} target={editor} onClose={() => setEditor(null)} />;
  }

  return (
    <QueryState
      isPending={grades.isPending || programs.isPending || scales.isPending}
      error={grades.error ?? programs.error ?? scales.error}
      empty={gradeList.length === 0}
      emptyText={t("academicGrading.subjects.noGrades")}
    >
      <div className="principal-school__filters">
        <Select
          label={t("academicGrading.subjects.gradeLabel")}
          options={gradeList.map((g) => ({
            value: g.id,
            label: programs.data?.some((p) => p.grade_level_id === g.id)
              ? localName(g.name, g.name_ar)
              : t("academicGrading.subjects.gradeNotSetUp", { name: localName(g.name, g.name_ar) }),
          }))}
          value={grade?.id}
          onChange={setPickedGradeId}
        />
      </div>
      {grade ? (
        <>
          <ProgramForm
            key={`${grade.id}-${program?.updated_at ?? "new"}`}
            ctx={ctx}
            gradeLevelId={grade.id}
            gradeName={localName(grade.name, grade.name_ar)}
            program={program}
            scales={scales.data ?? []}
          />
          {program ? (
            <DescriptorScaleForm
              key={`descriptors-${grade.id}-${program.updated_at}`}
              ctx={ctx}
              gradeLevelId={grade.id}
              program={program}
            />
          ) : null}
          {program ? (
            <GradeSubjects
              ctx={ctx}
              gradeLevelId={grade.id}
              gradeName={localName(grade.name, grade.name_ar)}
              onEdit={setEditor}
            />
          ) : null}
        </>
      ) : null}
    </QueryState>
  );
}

type ResultFormat = GradeProgram["result_format"];
const RESULT_FORMATS: readonly ResultFormat[] = ["percentage", "out_of", "gpa", "points_total"];
type PredictedVisibility = GradeProgram["predicted_grades_visibility"];
const PREDICTED_VISIBILITIES: readonly PredictedVisibility[] = ["staff", "students_and_parents"];
type RankBasis = GradeProgram["rank_basis"];
type RankScope = GradeProgram["rank_scope"];
type RankVisibility = GradeProgram["rank_visibility"];
const RANK_SCOPES: readonly RankScope[] = ["section", "grade_level"];
const RANK_VISIBILITIES: readonly RankVisibility[] = ["staff", "students_and_parents"];
/**
 * A GPA basis needs the grade's result shown as a GPA, and the diploma total a points-total grade
 * (the API refuses them otherwise).
 */
const rankBases = (format: ResultFormat): readonly RankBasis[] =>
  format === "gpa"
    ? ["average", "gpa", "weighted_gpa"]
    : format === "points_total"
      ? ["average", "points_total"]
      : ["average"];

function ProgramForm({
  ctx,
  gradeLevelId,
  gradeName,
  program,
  scales,
}: {
  ctx: SetupContext;
  gradeLevelId: string;
  gradeName: string;
  program: GradeProgram | undefined;
  scales: readonly GradeScale[];
}) {
  const { t } = useTranslation();
  const { show } = useToast();
  const save = useSaveGradeProgram();
  const [scaleId, setScaleId] = useState(program?.grade_scale_id ?? "");
  const [approval, setApproval] = useState(program?.mark_approval_required ?? false);
  const [maxFailed, setMaxFailed] = useState(
    String(program?.max_failed_subjects_for_supplementary ?? 2),
  );
  const [decimals, setDecimals] = useState(String(program?.average_rounding_decimals ?? 2));
  const [mode, setMode] = useState<RoundingMode>(program?.average_rounding_mode ?? "half_up");
  const [resultFormat, setResultFormat] = useState<ResultFormat>(
    program?.result_format ?? "percentage",
  );
  const [scaleMax, setScaleMax] = useState(
    program?.result_scale_max == null ? "" : String(program.result_scale_max),
  );
  const [predicted, setPredicted] = useState(program?.predicted_grades_enabled ?? false);
  const [predictedVisibility, setPredictedVisibility] = useState<PredictedVisibility>(
    program?.predicted_grades_visibility ?? "staff",
  );
  const [diploma, setDiploma] = useState<DiplomaConfig>(
    program?.diploma_config ?? defaultDiplomaConfig(),
  );
  const [rankEnabled, setRankEnabled] = useState(program?.rank_enabled ?? false);
  const [rankBasis, setRankBasis] = useState<RankBasis>(program?.rank_basis ?? "average");
  const [rankScope, setRankScope] = useState<RankScope>(program?.rank_scope ?? "section");
  const [rankVisibility, setRankVisibility] = useState<RankVisibility>(
    program?.rank_visibility ?? "staff",
  );
  const disabled = !ctx.can.manage || !ctx.configEditable;
  const bases = rankBases(resultFormat);
  const basis = bases.includes(rankBasis) ? rankBasis : "average";

  function chooseResultFormat(next: ResultFormat) {
    setResultFormat(next);
    // Start each format from its usual maximum: out of 20, a 4-point GPA, 45 diploma points.
    if (next !== program?.result_format)
      setScaleMax(
        next === "percentage" ? "" : next === "gpa" ? "4" : next === "points_total" ? "45" : "20",
      );
  }

  function submit() {
    save.mutate(
      {
        yearId: ctx.year.id,
        gradeLevelId,
        body: {
          grade_scale_id: scaleId === "" ? null : scaleId,
          mark_approval_required: approval,
          max_failed_subjects_for_supplementary: Number(maxFailed),
          average_rounding_decimals: Number(decimals),
          average_rounding_mode: mode,
          result_format: resultFormat,
          result_scale_max: resultFormat === "percentage" ? null : Number(scaleMax),
          ...(resultFormat === "points_total" ? { diploma_config: diploma } : {}),
          predicted_grades_enabled: predicted,
          predicted_grades_visibility: predictedVisibility,
          rank_enabled: rankEnabled,
          rank_basis: basis,
          rank_scope: rankScope,
          rank_visibility: rankVisibility,
        },
      },
      {
        onSuccess: () =>
          show({ variant: "success", title: t("academicGrading.subjects.program.saved") }),
        onError: (error) =>
          show({
            variant: "error",
            title: t("academicGrading.subjects.program.failed"),
            description: problemMessage(error, t),
          }),
      },
    );
  }

  return (
    <section className="ag-block ag-card" aria-labelledby="ag-program-heading">
      <h2 id="ag-program-heading">
        {t("academicGrading.subjects.program.heading", { grade: gradeName })}
      </h2>
      {program ? null : (
        <p className="ag-notice">{t("academicGrading.subjects.program.notSetUp")}</p>
      )}
      <fieldset className="ag-fieldset ag-fieldset--plain" disabled={disabled}>
        <legend className="sf-visually-hidden">
          {t("academicGrading.subjects.program.heading", { grade: gradeName })}
        </legend>
        <div className="ag-grid">
          <Select
            label={t("academicGrading.subjects.program.scale")}
            options={[
              { value: "", label: t("academicGrading.subjects.program.noScale") },
              ...scales.map((scale) => ({ value: scale.id, label: scale.name })),
            ]}
            value={scaleId}
            onChange={setScaleId}
            disabled={disabled}
          />
          <Input
            label={t("academicGrading.subjects.program.maxFailed")}
            helperText={t("academicGrading.subjects.program.maxFailedHelp")}
            type="number"
            min={0}
            max={50}
            value={maxFailed}
            onChange={(event) => setMaxFailed(event.target.value)}
          />
          <Input
            label={t("academicGrading.subjects.program.decimals")}
            type="number"
            min={0}
            max={4}
            value={decimals}
            onChange={(event) => setDecimals(event.target.value)}
          />
          <Select
            label={t("academicGrading.subjects.program.mode")}
            options={ROUNDING_MODES.map((value) => ({
              value,
              label: t(`academicGrading.rounding.${value}`),
            }))}
            value={mode}
            onChange={setMode}
            disabled={disabled}
          />
          <Select
            label={t("academicGrading.subjects.program.resultFormat")}
            helperText={t("academicGrading.subjects.program.resultFormatHelp")}
            options={RESULT_FORMATS.map((value) => ({
              value,
              label: t(`academicGrading.resultFormat.${value}`),
            }))}
            value={resultFormat}
            onChange={chooseResultFormat}
            disabled={disabled}
          />
          {resultFormat === "percentage" ? null : (
            <Input
              label={
                resultFormat === "gpa"
                  ? t("academicGrading.subjects.program.gpaMax")
                  : resultFormat === "points_total"
                    ? t("academicGrading.subjects.program.pointsMax")
                    : t("academicGrading.subjects.program.outOfMax")
              }
              helperText={
                resultFormat === "gpa"
                  ? t("academicGrading.subjects.program.gpaMaxHelp")
                  : resultFormat === "points_total"
                    ? t("academicGrading.subjects.program.pointsMaxHelp")
                    : t("academicGrading.subjects.program.outOfMaxHelp")
              }
              type="number"
              min={1}
              max={resultFormat === "gpa" ? 10 : 1000}
              step="any"
              required
              value={scaleMax}
              onChange={(event) => setScaleMax(event.target.value)}
            />
          )}
        </div>
        {resultFormat === "points_total" ? (
          <DiplomaSettings value={diploma} onChange={setDiploma} disabled={disabled} />
        ) : null}
        <Checkbox
          label={t("academicGrading.subjects.program.approval")}
          checked={approval}
          onChange={(event) => setApproval(event.target.checked)}
        />
        <Checkbox
          label={t("academicGrading.subjects.program.predicted")}
          checked={predicted}
          onChange={(event) => setPredicted(event.target.checked)}
        />
        {predicted ? (
          <div className="ag-grid">
            <Select
              label={t("academicGrading.subjects.program.predictedVisibility")}
              helperText={t("academicGrading.subjects.program.predictedVisibilityHelp")}
              options={PREDICTED_VISIBILITIES.map((value) => ({
                value,
                label: t(`academicGrading.predictedVisibility.${value}`),
              }))}
              value={predictedVisibility}
              onChange={setPredictedVisibility}
              disabled={disabled}
            />
          </div>
        ) : null}
        <h3 className="ag-subheading">{t("academicGrading.subjects.program.rank.heading")}</h3>
        <Checkbox
          label={t("academicGrading.subjects.program.rank.enabled")}
          checked={rankEnabled}
          onChange={(event) => setRankEnabled(event.target.checked)}
        />
        <p className="ag-muted">{t("academicGrading.subjects.program.rank.enabledHelp")}</p>
        {rankEnabled ? (
          <div className="ag-grid">
            <Select
              label={t("academicGrading.subjects.program.rank.basis")}
              helperText={
                resultFormat === "gpa" || resultFormat === "points_total"
                  ? undefined
                  : t("academicGrading.subjects.program.rank.basisHelp")
              }
              options={bases.map((value) => ({
                value,
                label: t(`academicGrading.rank.basis.${value}`),
              }))}
              value={basis}
              onChange={setRankBasis}
              disabled={disabled}
            />
            <Select
              label={t("academicGrading.subjects.program.rank.scope")}
              helperText={t("academicGrading.subjects.program.rank.scopeHelp")}
              options={RANK_SCOPES.map((value) => ({
                value,
                label: t(`academicGrading.rank.scope.${value}`),
              }))}
              value={rankScope}
              onChange={setRankScope}
              disabled={disabled}
            />
            <Select
              label={t("academicGrading.subjects.program.rank.visibility")}
              helperText={t("academicGrading.subjects.program.rank.visibilityHelp")}
              options={RANK_VISIBILITIES.map((value) => ({
                value,
                label: t(`academicGrading.rank.visibility.${value}`),
              }))}
              value={rankVisibility}
              onChange={setRankVisibility}
              disabled={disabled}
            />
          </div>
        ) : null}
      </fieldset>
      {disabled ? null : (
        <div className="ag-actions">
          <Button type="button" loading={save.isPending} onClick={submit}>
            {program
              ? t("academicGrading.subjects.program.save")
              : t("academicGrading.subjects.program.setUp")}
          </Button>
        </div>
      )}
    </section>
  );
}

function GradeSubjects({
  ctx,
  gradeLevelId,
  gradeName,
  onEdit,
}: {
  ctx: SetupContext;
  gradeLevelId: string;
  gradeName: string;
  onEdit: (target: EditorTarget) => void;
}) {
  const { t } = useTranslation();
  const localName = useLocalizedName();
  const { formatNumber } = useFormatters();
  const { show } = useToast();
  const configs = useGradeSubjectConfigs(ctx.year.id, gradeLevelId);
  const subjects = useSubjects(ctx.can.manage);
  const remove = useDeleteSubjectConfig();
  const [newSubjectId, setNewSubjectId] = useState<string>();
  const [pendingRemove, setPendingRemove] = useState<SubjectConfig | null>(null);
  const canEdit = ctx.can.manage && ctx.configEditable;

  // Grade defaults only; section-only subjects are listed on the Sections tab.
  const defaults = (configs.data ?? []).filter((config) => config.section_id === null);
  const configured = new Set(defaults.map((config) => config.subject.id));
  const available = (subjects.data ?? []).filter((subject) => !configured.has(subject.id));

  function confirmRemove() {
    if (!pendingRemove) return;
    remove.mutate(pendingRemove.id, {
      onSuccess: () => {
        show({ variant: "success", title: t("academicGrading.subjects.removed") });
        setPendingRemove(null);
      },
      onError: (error) => {
        show({
          variant: "error",
          title: t("academicGrading.subjects.removeFailed"),
          description: problemMessage(error, t),
        });
        setPendingRemove(null);
      },
    });
  }

  return (
    <section className="ag-block" aria-labelledby="ag-grade-subjects-heading">
      <div className="ag-head">
        <h2 id="ag-grade-subjects-heading">
          {t("academicGrading.subjects.heading", { grade: gradeName })}
        </h2>
      </div>
      <p className="ag-muted">{t("academicGrading.subjects.inheritHelp")}</p>
      {canEdit ? (
        <div className="principal-school__filters">
          <Select
            label={t("academicGrading.subjects.addLabel")}
            options={available.map((subject) => ({
              value: subject.id,
              label: `${localName(subject.name, subject.name_ar)} (${subject.code})`,
            }))}
            value={newSubjectId}
            onChange={setNewSubjectId}
            placeholder={
              subjects.isPending
                ? t("academicGrading.common.loading")
                : t("academicGrading.subjects.addPlaceholder")
            }
            disabled={available.length === 0}
          />
          <div className="principal-school__actions">
            <Button
              type="button"
              disabled={!newSubjectId}
              onClick={() => {
                const subject = available.find((s) => s.id === newSubjectId);
                if (!subject) return;
                onEdit({
                  kind: "create",
                  gradeLevelId,
                  sectionId: null,
                  subjectId: subject.id,
                  subjectName: localName(subject.name, subject.name_ar),
                });
              }}
            >
              {t("academicGrading.subjects.add")}
            </Button>
          </div>
        </div>
      ) : null}
      <Table caption={t("academicGrading.subjects.caption", { grade: gradeName })} hideCaption>
        <Table.Header>
          <Table.Row>
            <Table.HeaderCell>{t("academicGrading.subjects.columns.subject")}</Table.HeaderCell>
            <Table.HeaderCell>{t("academicGrading.subjects.columns.requirement")}</Table.HeaderCell>
            <Table.HeaderCell>{t("academicGrading.subjects.columns.method")}</Table.HeaderCell>
            <Table.HeaderCell>{t("academicGrading.subjects.columns.weights")}</Table.HeaderCell>
            <Table.HeaderCell>{t("academicGrading.subjects.columns.validity")}</Table.HeaderCell>
            <Table.HeaderCell>{t("academicGrading.subjects.columns.actions")}</Table.HeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body
          columnCount={6}
          loading={configs.isPending}
          empty={
            configs.isError ? problemMessage(configs.error, t) : t("academicGrading.subjects.empty")
          }
        >
          {defaults.map((config) => {
            const errors = config.issues.filter((issue) => issue.severity === "error").length;
            const warnings = config.issues.length - errors;
            return (
              <Table.Row key={config.id}>
                <Table.Cell>
                  {config.subject.name} <span className="ag-muted">({config.subject.code})</span>
                </Table.Cell>
                <Table.Cell>{t(`academicGrading.requirement.${config.requirement}`)}</Table.Cell>
                <Table.Cell>{t(`academicGrading.method.${config.grading_method}`)}</Table.Cell>
                <Table.Cell>
                  {config.grading_method === "weighted"
                    ? t("academicGrading.subjects.weightTotals", {
                        term: formatNumber(config.weight_summary.termCategoryTotal),
                        annual: formatNumber(config.weight_summary.annualTotal),
                      })
                    : "—"}
                </Table.Cell>
                <Table.Cell>
                  {config.valid ? (
                    <Badge tone="success">{t("academicGrading.subjects.valid")}</Badge>
                  ) : (
                    <Badge tone="danger">
                      {t("academicGrading.subjects.errors", { count: errors })}
                    </Badge>
                  )}{" "}
                  {warnings > 0 ? (
                    <Badge tone="warning">
                      {t("academicGrading.subjects.warnings", { count: warnings })}
                    </Badge>
                  ) : null}
                </Table.Cell>
                <Table.Cell>
                  <div className="sections-page__row-actions">
                    <Button
                      type="button"
                      variant="secondary"
                      aria-label={t("academicGrading.subjects.editLabel", {
                        subject: config.subject.name,
                      })}
                      onClick={() => onEdit({ kind: "edit", configId: config.id })}
                    >
                      {canEdit
                        ? t("academicGrading.common.edit")
                        : t("academicGrading.common.view")}
                    </Button>
                    {ctx.can.manage ? (
                      <Button
                        type="button"
                        variant="tertiary"
                        aria-label={t("academicGrading.subjects.removeLabel", {
                          subject: config.subject.name,
                        })}
                        onClick={() => setPendingRemove(config)}
                      >
                        {t("academicGrading.common.remove")}
                      </Button>
                    ) : null}
                  </div>
                </Table.Cell>
              </Table.Row>
            );
          })}
        </Table.Body>
      </Table>
      <ConfirmModal
        open={pendingRemove !== null}
        title={t("academicGrading.subjects.removeTitle", {
          subject: pendingRemove?.subject.name ?? "",
        })}
        description={t("academicGrading.subjects.removeDescription")}
        confirmLabel={t("academicGrading.common.remove")}
        blockedReason={
          ctx.configEditable ? undefined : t("academicGrading.errors.codes.ACADEMIC_CONFIG_LOCKED")
        }
        submitting={remove.isPending}
        onCancel={() => setPendingRemove(null)}
        onConfirm={confirmRemove}
      />
    </section>
  );
}
