import { ApiError } from "@studafy/api-client";
import { Button, Input, Modal, Select, useToast } from "@studafy/ui";
import { useEffect, useState } from "react";

import { useTranslation } from "../../../lib/i18n";

import { useCreateGradeLevel, useUpdateGradeLevel } from "./mutations";

import type { GradeLevel } from "./queries";
import type { SelectOption } from "@studafy/ui";

/** Mirrors `createGradeLevelBodySchema`: a 1–100 character name and a 0–32767 sort order. */
const MAX_NAME_LENGTH = 100;
const MAX_SORT_ORDER = 32767;

type Stage = NonNullable<GradeLevel["stage"]>;
/** The school stages a grade can be in (`grade_levels.stage`), youngest first. */
export const GRADE_STAGES: readonly Stage[] = ["kg", "primary", "secondary"];
/**
 * The select's choice besides a stage: on a new grade, leave it to the server, which works the
 * stage out from the name ("Grade 11" is secondary); on an existing one, clear it.
 */
const NO_STAGE = "none";
type StageChoice = Stage | typeof NO_STAGE;

export interface GradeLevelModalProps {
  open: boolean;
  /** `null` adds a grade; otherwise renames or reorders this one. */
  grade: GradeLevel | null;
  /** Prefilled order for a new grade, so it lands after the existing ones. */
  nextSortOrder: number;
  onClose: () => void;
}

function apiErrorDescription(error: unknown): string | undefined {
  return error instanceof ApiError ? (error.detail ?? error.title) : undefined;
}

/**
 * Adds a grade ("Grade 10") or edits one's name, stage (KG, primary, secondary) and position in the
 * school's list of grades. A secondary grade brings the setup guide's secondary-school steps.
 */
export function GradeLevelModal({ open, grade, nextSortOrder, onClose }: GradeLevelModalProps) {
  const { t } = useTranslation();
  const { show } = useToast();
  const create = useCreateGradeLevel();
  const update = useUpdateGradeLevel();
  const saving = grade ? update : create;
  const [name, setName] = useState("");
  const [nameAr, setNameAr] = useState("");
  const [sortOrder, setSortOrder] = useState("0");
  const [stage, setStage] = useState<StageChoice>(NO_STAGE);

  useEffect(() => {
    if (!open) return;
    setName(grade?.name ?? "");
    setNameAr(grade?.name_ar ?? "");
    setSortOrder(String(grade?.sort_order ?? nextSortOrder));
    setStage(grade?.stage ?? NO_STAGE);
  }, [open, grade, nextSortOrder]);

  const stageOptions: SelectOption<StageChoice>[] = [
    {
      value: NO_STAGE,
      label: grade ? t("principal.sections.stage.none") : t("principal.sections.stage.fromName"),
    },
    ...GRADE_STAGES.map((value) => ({
      value,
      label: t(`principal.sections.stage.${value}`),
    })),
  ];

  const parsedOrder = Number(sortOrder);
  const orderValid =
    sortOrder.trim() !== "" &&
    Number.isInteger(parsedOrder) &&
    parsedOrder >= 0 &&
    parsedOrder <= MAX_SORT_ORDER;
  const canSubmit = name.trim() !== "" && orderValid;

  function handleSubmit() {
    if (!canSubmit) return;
    // A blank Arabic name clears it on an edit and is left out of a new grade.
    const arabic = nameAr.trim() || null;
    // A new grade with no stage chosen leaves it out, and the server works it out from the name;
    // on an edit, "Not set" clears it.
    const chosenStage = stage === NO_STAGE ? null : stage;
    const body = grade
      ? { name: name.trim(), name_ar: arabic, sort_order: parsedOrder, stage: chosenStage }
      : {
          name: name.trim(),
          sort_order: parsedOrder,
          ...(arabic ? { name_ar: arabic } : {}),
          ...(chosenStage ? { stage: chosenStage } : {}),
        };
    const onSuccess = () => {
      show({
        variant: "success",
        title: grade
          ? t("principal.sections.gradeModal.updated")
          : t("principal.sections.gradeModal.created"),
      });
      onClose();
    };
    const onError = (error: unknown) =>
      show({
        variant: "error",
        title: t("principal.sections.gradeModal.saveFailed"),
        description: apiErrorDescription(error),
      });

    if (grade) {
      update.mutate({ gradeLevelId: grade.id, body }, { onSuccess, onError });
    } else {
      create.mutate(body, { onSuccess, onError });
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        grade
          ? t("principal.sections.gradeModal.editTitle")
          : t("principal.sections.gradeModal.addTitle")
      }
    >
      <Modal.Body>
        <div className="sections-form">
          <Input
            label={t("principal.sections.gradeModal.name")}
            value={name}
            required
            maxLength={MAX_NAME_LENGTH}
            placeholder={t("principal.sections.gradeModal.namePlaceholder")}
            onChange={(event) => setName(event.target.value)}
          />
          <Input
            label={t("principal.sections.nameAr")}
            helperText={t("principal.sections.nameArHelper")}
            value={nameAr}
            maxLength={MAX_NAME_LENGTH}
            dir="rtl"
            lang="ar"
            onChange={(event) => setNameAr(event.target.value)}
          />
          <Select<StageChoice>
            label={t("principal.sections.stage.label")}
            options={stageOptions}
            value={stage}
            onChange={setStage}
            helperText={t("principal.sections.stage.helper")}
          />
          <Input
            label={t("principal.sections.gradeModal.sortOrder")}
            type="number"
            min={0}
            max={MAX_SORT_ORDER}
            step={1}
            value={sortOrder}
            required
            onChange={(event) => setSortOrder(event.target.value)}
            helperText={t("principal.sections.gradeModal.sortOrderHelper")}
            error={orderValid ? undefined : t("principal.sections.gradeModal.sortOrderInvalid")}
          />
        </div>
      </Modal.Body>
      <Modal.Footer>
        <Button type="button" variant="tertiary" onClick={onClose}>
          {t("principal.common.cancel")}
        </Button>
        <Button
          type="button"
          loading={saving.isPending}
          disabled={!canSubmit}
          onClick={handleSubmit}
        >
          {grade ? t("principal.sections.gradeModal.save") : t("principal.sections.gradeModal.add")}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
