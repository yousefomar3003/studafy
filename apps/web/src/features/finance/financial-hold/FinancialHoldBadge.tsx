import { ApiError } from "@studafy/api-client";
import { PERMISSIONS } from "@studafy/constants";
import { Button, Modal, useToast } from "@studafy/ui";
import { useId, useState } from "react";

import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";

import { useOverrideFinancialHold, useStudentHolds } from "./queries";

import "./financial-hold.css";

import type { StudentHold } from "./queries";
import type { FormEvent } from "react";

/** "Financial hold" (or "Hold lifted") for one student's hold; nothing when there is none. */
export function FinancialHoldTag({ hold }: { hold: StudentHold | undefined }) {
  const { t } = useTranslation();
  if (!hold?.over_threshold) return null;
  return (
    <span
      className="financial-hold-tag"
      data-state={hold.on_hold ? "held" : "overridden"}
      title={
        hold.amount && hold.currency
          ? t("finance.financialHold.tagTitle", { amount: hold.amount, currency: hold.currency })
          : undefined
      }
    >
      {hold.on_hold ? t("finance.financialHold.tag") : t("finance.financialHold.overriddenTag")}
    </span>
  );
}

/**
 * A student's financial hold on their finance page: the badge, what it is about, and (with
 * `billing:update`) overriding it with a reason or putting it back. Renders nothing while the
 * school's hold is off or the student owes under its threshold.
 */
export function FinancialHoldPanel({ studentId }: { studentId: string }) {
  const { t } = useTranslation();
  const { show } = useToast();
  const canOverride = usePermissions().has(PERMISSIONS.BILLING_UPDATE);
  const holds = useStudentHolds([studentId]);
  const mutation = useOverrideFinancialHold(studentId);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const reasonId = useId();

  const hold = holds.data?.holds.get(studentId);
  if (!hold?.over_threshold) return null;

  const blocks = [
    hold.blocks_promotion ? t("finance.financialHold.blocksPromotion") : null,
    hold.blocks_report_cards ? t("finance.financialHold.blocksReportCards") : null,
  ].filter(Boolean);
  const tooShort = reason.trim().length < 3;

  function onError(error: unknown) {
    show({
      variant: "error",
      title: t("finance.financialHold.overrideError"),
      description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (tooShort) return;
    mutation.mutate(reason.trim(), {
      onSuccess: () => {
        show({ variant: "success", title: t("finance.financialHold.overriddenToast") });
        setOpen(false);
        setReason("");
        setTouched(false);
      },
      onError,
    });
  }

  return (
    <section className="financial-hold-panel" aria-label={t("finance.financialHold.tag")}>
      <FinancialHoldTag hold={hold} />
      <p>
        {t("finance.financialHold.owes", { amount: hold.amount, currency: hold.currency })}
        {blocks.length > 0
          ? ` ${t("finance.financialHold.blocks", { what: blocks.join(" · ") })}`
          : ""}
      </p>
      {hold.override ? (
        <p className="financial-hold-panel__muted">
          {t("finance.financialHold.overrideReason", { reason: hold.override.reason })}
        </p>
      ) : null}
      {canOverride ? (
        hold.overridden ? (
          <Button
            type="button"
            variant="secondary"
            loading={mutation.isPending}
            onClick={() =>
              mutation.mutate(null, {
                onSuccess: () =>
                  show({ variant: "success", title: t("finance.financialHold.revokedToast") }),
                onError,
              })
            }
          >
            {t("finance.financialHold.revoke")}
          </Button>
        ) : (
          <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
            {t("finance.financialHold.override")}
          </Button>
        )
      ) : null}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("finance.financialHold.overrideTitle")}
        description={t("finance.financialHold.overrideDescription")}
      >
        <form onSubmit={submit} noValidate>
          <Modal.Body>
            <div className="sf-field">
              <label className="sf-field__label" htmlFor={reasonId}>
                {t("finance.financialHold.reason")}
              </label>
              <div className="sf-input">
                <textarea
                  id={reasonId}
                  className="sf-input__control"
                  rows={3}
                  maxLength={500}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  aria-invalid={touched && tooShort ? true : undefined}
                />
              </div>
              {touched && tooShort ? (
                <p className="sf-field__error" role="alert">
                  {t("finance.financialHold.reasonRequired")}
                </p>
              ) : null}
            </div>
          </Modal.Body>
          <Modal.Footer>
            <Button type="button" variant="tertiary" onClick={() => setOpen(false)}>
              {t("finance.common.cancel")}
            </Button>
            <Button type="submit" loading={mutation.isPending}>
              {t("finance.financialHold.overrideConfirm")}
            </Button>
          </Modal.Footer>
        </form>
      </Modal>
    </section>
  );
}
