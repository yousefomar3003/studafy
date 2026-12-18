import { ApiError } from "@studafy/api-client";
import { PERMISSIONS } from "@studafy/constants";
import { Button, Card, Checkbox, Input, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { Loading } from "../../../components/Loading";
import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import {
  fetchFinancialHoldSettings,
  FINANCIAL_HOLD_SETTINGS_KEY,
  useSaveFinancialHoldSettings,
} from "../financial-hold/queries";
import { FinancePageHeader } from "../shared";

import "../financial-hold/financial-hold.css";

import type { FormEvent } from "react";

/**
 * Financial hold (`/portal/finance/settings/financial-hold`), readable with `billing:read`; saving
 * needs `organization:manageSettings`, like the tax settings. Off by default. When on, a student who
 * owes at least the amount (counting invoices at least the given days past due) is not placed in
 * next year's classes and, if chosen, their report cards are held back from the parent app, until
 * the balance is settled or finance overrides the hold on the student's finance page.
 */
export default function FinancialHoldSettingsPage() {
  const { t } = useTranslation();
  const { show } = useToast();
  const canEdit = usePermissions().has(PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS);
  const query = useQuery({
    queryKey: FINANCIAL_HOLD_SETTINGS_KEY,
    queryFn: fetchFinancialHoldSettings,
  });
  const save = useSaveFinancialHoldSettings();

  const [enabled, setEnabled] = useState(false);
  const [amount, setAmount] = useState("");
  const [days, setDays] = useState("");
  const [blocksPromotion, setBlocksPromotion] = useState(true);
  const [blocksReportCards, setBlocksReportCards] = useState(false);

  useEffect(() => {
    const settings = query.data;
    if (!settings) return;
    setEnabled(settings.is_enabled);
    setAmount(settings.min_outstanding ?? "");
    setDays(settings.min_days_overdue === null ? "" : String(settings.min_days_overdue));
    setBlocksPromotion(settings.blocks_promotion);
    setBlocksReportCards(settings.blocks_report_cards);
  }, [query.data]);

  const amountValue = Number(amount);
  const daysValue = Number(days);
  const amountValid = amount.trim() === "" || (Number.isFinite(amountValue) && amountValue > 0);
  const daysValid =
    days.trim() === "" || (Number.isInteger(daysValue) && daysValue >= 0 && daysValue <= 3650);
  const needsThreshold = enabled && amount.trim() === "" && days.trim() === "";
  const needsBlock = enabled && !blocksPromotion && !blocksReportCards;
  const invalid = !amountValid || !daysValid || needsThreshold || needsBlock;

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canEdit || invalid) return;
    save.mutate(
      {
        is_enabled: enabled,
        min_outstanding: amount.trim() === "" ? null : amountValue,
        min_days_overdue: days.trim() === "" ? null : daysValue,
        blocks_promotion: blocksPromotion,
        blocks_report_cards: blocksReportCards,
      },
      {
        onSuccess: () => show({ variant: "success", title: t("finance.financialHold.savedToast") }),
        onError: (error) =>
          show({
            variant: "error",
            title: t("finance.financialHold.saveError"),
            description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
          }),
      },
    );
  }

  if (query.isPending) return <Loading />;
  if (query.isError) return <p role="alert">{t("finance.financialHold.loadError")}</p>;

  return (
    <div className="financial-hold-settings">
      <FinancePageHeader
        helpTo={helpPath("financial-hold")}
        title={t("finance.financialHold.title")}
        description={t("finance.financialHold.intro")}
      />
      {!canEdit ? <p role="note">{t("finance.financialHold.readOnly")}</p> : null}

      <Card as="section" aria-label={t("finance.financialHold.title")}>
        <Card.Body>
          <form className="financial-hold-settings__form" onSubmit={handleSubmit} noValidate>
            <fieldset className="financial-hold-settings__fieldset">
              <Checkbox
                disabled={!canEdit}
                label={t("finance.financialHold.enabled")}
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              <Input
                disabled={!canEdit}
                label={t("finance.financialHold.minAmount")}
                helperText={t("finance.financialHold.minAmountHelp")}
                inputMode="decimal"
                suffix={query.data.currency ?? undefined}
                value={amount}
                error={amountValid ? undefined : t("finance.financialHold.amountInvalid")}
                onChange={(event) => setAmount(event.target.value)}
              />
              <Input
                disabled={!canEdit}
                label={t("finance.financialHold.minDays")}
                helperText={t("finance.financialHold.minDaysHelp")}
                inputMode="numeric"
                value={days}
                error={daysValid ? undefined : t("finance.financialHold.daysInvalid")}
                onChange={(event) => setDays(event.target.value)}
              />
              <Checkbox
                disabled={!canEdit}
                label={t("finance.financialHold.blocksPromotionLabel")}
                checked={blocksPromotion}
                onChange={(event) => setBlocksPromotion(event.target.checked)}
              />
              <Checkbox
                disabled={!canEdit}
                label={t("finance.financialHold.blocksReportCardsLabel")}
                checked={blocksReportCards}
                onChange={(event) => setBlocksReportCards(event.target.checked)}
              />
            </fieldset>
            {needsThreshold ? (
              <p className="sf-field__error" role="alert">
                {t("finance.financialHold.needThreshold")}
              </p>
            ) : null}
            {needsBlock ? (
              <p className="sf-field__error" role="alert">
                {t("finance.financialHold.needBlock")}
              </p>
            ) : null}
            <p className="financial-hold-panel__muted">{t("finance.financialHold.overrideNote")}</p>
            {canEdit ? (
              <div>
                <Button type="submit" loading={save.isPending} disabled={invalid}>
                  {t("finance.financialHold.save")}
                </Button>
              </div>
            ) : null}
          </form>
        </Card.Body>
      </Card>
    </div>
  );
}
