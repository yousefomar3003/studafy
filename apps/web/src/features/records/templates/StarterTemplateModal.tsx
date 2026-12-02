import { ApiError } from "@studafy/api-client";
import { Button, Modal, useToast } from "@studafy/ui";

import { useTranslation } from "../../../lib/i18n";

import { useApplyRecordStarter } from "./mutations";
import { useRecordStarterQuery } from "./queries";

import type { RecordStarterField, RecordStarterSubjectKind } from "./queries";

export interface StarterTemplateModalProps {
  open: boolean;
  kind: RecordStarterSubjectKind;
  onClose: () => void;
}

/**
 * "Start from a ready-made template": shows the fields the starter would add -- and the ones it
 * would skip because the school already has a field so labelled -- then adds them as drafts. The
 * admin reviews them in the editor and publishes as usual; nothing here publishes or changes an
 * existing field.
 */
export function StarterTemplateModal({ open, kind, onClose }: StarterTemplateModalProps) {
  const { t, i18n } = useTranslation();
  const { show } = useToast();
  const starter = useRecordStarterQuery(kind, open);
  const apply = useApplyRecordStarter(kind);

  const fields = starter.data?.fields ?? [];
  const toAdd = fields.filter((field) => !field.already_on_template);
  const toSkip = fields.filter((field) => field.already_on_template);
  const labelOf = (field: RecordStarterField) =>
    i18n.language === "ar" ? field.label_ar : field.label_en;

  function handleApply() {
    apply.mutate(undefined, {
      onSuccess: (result) => {
        show({
          variant: "success",
          title: t("recordTemplates.starter.applied", {
            count: result.added.length,
          }),
          description: t("recordTemplates.starter.reviewThenPublish"),
        });
        onClose();
      },
      onError: (error) =>
        show({
          variant: "error",
          title: t("recordTemplates.starter.applyError"),
          description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
        }),
    });
  }

  return (
    <Modal open={open} onClose={onClose} title={t("recordTemplates.starter.title")}>
      <Modal.Body>
        <p>{t(`recordTemplates.starter.intro.${kind}`)}</p>
        <p className="record-templates__muted">{t("recordTemplates.starter.neverOverwrites")}</p>
        {starter.isPending ? (
          <p className="record-templates__muted">{t("recordTemplates.common.loading")}</p>
        ) : starter.isError ? (
          <p className="record-templates__error" role="alert">
            {t("recordTemplates.starter.loadError")}
          </p>
        ) : (
          <>
            <section aria-labelledby={`starter-add-${kind}`}>
              <h4 id={`starter-add-${kind}`}>
                {t("recordTemplates.starter.addHeading", {
                  count: toAdd.length,
                })}
              </h4>
              {toAdd.length === 0 ? (
                <p className="record-templates__muted">
                  {t("recordTemplates.starter.nothingToAdd")}
                </p>
              ) : (
                <ul className="record-templates__fields">
                  {toAdd.map((field) => (
                    <StarterRow key={field.key} field={field} label={labelOf(field)} />
                  ))}
                </ul>
              )}
            </section>
            {toSkip.length > 0 ? (
              <section aria-labelledby={`starter-skip-${kind}`}>
                <h4 id={`starter-skip-${kind}`}>
                  {t("recordTemplates.starter.skipHeading", {
                    count: toSkip.length,
                  })}
                </h4>
                <p className="record-templates__muted">{t("recordTemplates.starter.skipNote")}</p>
                <ul className="record-templates__fields">
                  {toSkip.map((field) => (
                    <StarterRow key={field.key} field={field} label={labelOf(field)} />
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button type="button" variant="tertiary" onClick={onClose}>
          {t("recordTemplates.common.cancel")}
        </Button>
        <Button
          type="button"
          onClick={handleApply}
          loading={apply.isPending}
          disabled={!starter.isSuccess || toAdd.length === 0}
        >
          {t("recordTemplates.starter.apply", {
            count: toAdd.length,
          })}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}

function StarterRow({ field, label }: { field: RecordStarterField; label: string }) {
  const { t } = useTranslation();
  return (
    <li className="record-templates__field">
      <div>
        <span className="record-templates__field-label">{label}</span>{" "}
        <span className="record-templates__muted">
          {t(`recordTemplates.types.${field.field_type}`)}
        </span>
        <div className="record-templates__badges">
          {field.sensitivity === "sensitive" ? (
            <span className="record-templates__badge" data-tone="warning">
              {t("recordTemplates.badges.sensitive")}
            </span>
          ) : null}
          {field.already_on_template ? (
            <span className="record-templates__badge">
              {t("recordTemplates.starter.alreadyOnForm")}
            </span>
          ) : null}
        </div>
      </div>
    </li>
  );
}
