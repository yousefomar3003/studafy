import { ApiError } from "@studafy/api-client";
import { PERMISSIONS } from "@studafy/constants";
import { Button, Card, Checkbox, Input, Modal, Select, useToast } from "@studafy/ui";
import { useEffect, useState } from "react";

import { Loading } from "../../../components/Loading";
import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { FamilyPickerField } from "../reports/FamilyPickerField";
import { FinancePageHeader } from "../shared";
import { FinanceStudentPicker } from "../students/FinanceStudentPicker";

import {
  useAddLateFeeExclusion,
  useLateFeeSettings,
  useRemoveLateFeeExclusion,
  useSaveLateFeeSettings,
} from "./queries";

import "./late-fees.css";

import type { LateFeeSettings } from "./queries";
import type { Family } from "../reports/queries";
import type { StudentIdentity } from "../students/FinanceStudentPicker";
import type { SelectOption } from "@studafy/ui";
import type { FormEvent } from "react";

type Method = LateFeeSettings["method"];
type Recurrence = LateFeeSettings["recurrence"];

function errorDescription(error: unknown): string | undefined {
  return error instanceof ApiError ? (error.detail ?? error.title) : undefined;
}

function positive(value: string): boolean {
  const number = Number(value);
  return value.trim() !== "" && Number.isFinite(number) && number > 0;
}

/**
 * Late fees (`/portal/finance/settings/late-fees`). Readable with `billing:read`; the rule needs
 * `organization:manageSettings` (the school admin), the exclusions `billing:update` (finance), as
 * the API. Off by default. When on, the nightly job charges each invoice (or plan instalment) still
 * owed past its due date plus the grace days a separate "Late fee" invoice, once or every month,
 * never more than the cap per invoice, and never to an excluded student or family.
 */
export default function LateFeeSettingsPage() {
  const { t } = useTranslation();
  const { show } = useToast();
  const permissions = usePermissions();
  const canEdit = permissions.has(PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS);
  const canExclude = permissions.has(PERMISSIONS.BILLING_UPDATE);
  const query = useLateFeeSettings();
  const save = useSaveLateFeeSettings();
  const addExclusion = useAddLateFeeExclusion();
  const removeExclusion = useRemoveLateFeeExclusion();
  // The exclusion whose removal (charging them late fees again) is awaiting confirmation.
  const [removing, setRemoving] = useState<LateFeeSettings["exclusions"][number] | null>(null);

  const [enabled, setEnabled] = useState(false);
  const [method, setMethod] = useState<Method>("fixed");
  const [fixedAmount, setFixedAmount] = useState("");
  const [percentage, setPercentage] = useState("");
  const [currency, setCurrency] = useState("");
  const [graceDays, setGraceDays] = useState("0");
  const [recurrence, setRecurrence] = useState<Recurrence>("once");
  const [cap, setCap] = useState("");

  const [excludeKind, setExcludeKind] = useState<"student" | "family">("student");
  const [student, setStudent] = useState<StudentIdentity | null>(null);
  const [family, setFamily] = useState<Family | null>(null);
  const [reason, setReason] = useState("");

  useEffect(() => {
    const settings = query.data;
    if (!settings) return;
    setEnabled(settings.is_enabled);
    setMethod(settings.method);
    setFixedAmount(settings.fixed_amount ?? "");
    setPercentage(settings.percentage !== null ? String(settings.percentage) : "");
    setCurrency(settings.currency ?? "");
    setGraceDays(String(settings.grace_days));
    setRecurrence(settings.recurrence);
    setCap(settings.max_per_invoice ?? "");
  }, [query.data]);

  if (query.isPending) return <Loading />;
  if (query.isError) return <p role="alert">{t("finance.lateFees.settings.loadError")}</p>;
  const settings = query.data;

  const amountValid = method === "fixed" ? positive(fixedAmount) : true;
  const percentValid =
    method === "percentage" ? positive(percentage) && Number(percentage) <= 100 : true;
  const graceValue = Number(graceDays);
  const graceValid = Number.isInteger(graceValue) && graceValue >= 0 && graceValue <= 365;
  const capValid = cap.trim() === "" || positive(cap);
  const currencyValid = /^[A-Za-z]{3}$/.test(currency.trim());
  const invalid = !amountValid || !percentValid || !graceValid || !capValid || !currencyValid;

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canEdit || invalid) return;
    save.mutate(
      {
        is_enabled: enabled,
        method,
        fixed_amount: method === "fixed" ? Number(fixedAmount) : null,
        percentage: method === "percentage" ? Number(percentage) : null,
        currency: currency.trim().toUpperCase(),
        grace_days: graceValue,
        recurrence,
        max_per_invoice: cap.trim() === "" ? null : Number(cap),
      },
      {
        onSuccess: () => show({ variant: "success", title: t("finance.lateFees.settings.saved") }),
        onError: (error) =>
          show({
            variant: "error",
            title: t("finance.lateFees.settings.saveError"),
            description: errorDescription(error),
          }),
      },
    );
  }

  function handleExclude(event: FormEvent) {
    event.preventDefault();
    const target =
      excludeKind === "student"
        ? student
          ? { student_id: student.id }
          : null
        : family
          ? { family_id: family.id }
          : null;
    if (!target) return;
    addExclusion.mutate(
      { ...target, ...(reason.trim() ? { reason: reason.trim() } : {}) },
      {
        onSuccess: () => {
          setStudent(null);
          setFamily(null);
          setReason("");
          show({ variant: "success", title: t("finance.lateFees.exclusions.added") });
        },
        onError: (error) =>
          show({
            variant: "error",
            title: t("finance.lateFees.exclusions.addError"),
            description: errorDescription(error),
          }),
      },
    );
  }

  const methodOptions: SelectOption<Method>[] = [
    { value: "fixed", label: t("finance.lateFees.settings.methods.fixed") },
    { value: "percentage", label: t("finance.lateFees.settings.methods.percentage") },
  ];
  const recurrenceOptions: SelectOption<Recurrence>[] = [
    { value: "once", label: t("finance.lateFees.settings.recurrences.once") },
    { value: "monthly", label: t("finance.lateFees.settings.recurrences.monthly") },
  ];
  const kindOptions: SelectOption<"student" | "family">[] = [
    { value: "student", label: t("finance.lateFees.exclusions.kinds.student") },
    { value: "family", label: t("finance.lateFees.exclusions.kinds.family") },
  ];

  return (
    <div className="late-fee-settings">
      <FinancePageHeader
        helpTo={helpPath("late-fees")}
        title={t("finance.lateFees.settings.title")}
        description={t("finance.lateFees.settings.intro")}
        links={[
          { label: t("finance.lateFees.settings.reportLink"), to: "/portal/finance/late-fees" },
        ]}
      />

      {!canEdit ? <p role="note">{t("finance.lateFees.settings.readOnly")}</p> : null}

      <Card as="section" aria-label={t("finance.lateFees.settings.rule")}>
        <Card.Body>
          <form className="late-fee-settings__form" onSubmit={handleSubmit} noValidate>
            <fieldset className="late-fee-settings__fieldset">
              <Checkbox
                disabled={!canEdit}
                label={t("finance.lateFees.settings.enabled")}
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              <Select
                disabled={!canEdit}
                label={t("finance.lateFees.settings.method")}
                options={methodOptions}
                value={method}
                onChange={setMethod}
              />
              {method === "fixed" ? (
                <Input
                  disabled={!canEdit}
                  label={t("finance.lateFees.settings.fixedAmount")}
                  inputMode="decimal"
                  suffix={currency.toUpperCase() || undefined}
                  value={fixedAmount}
                  error={amountValid ? undefined : t("finance.lateFees.settings.amountInvalid")}
                  onChange={(event) => setFixedAmount(event.target.value)}
                />
              ) : (
                <Input
                  disabled={!canEdit}
                  label={t("finance.lateFees.settings.percentage")}
                  helperText={t("finance.lateFees.settings.percentageHelp")}
                  inputMode="decimal"
                  suffix="%"
                  value={percentage}
                  error={percentValid ? undefined : t("finance.lateFees.settings.percentInvalid")}
                  onChange={(event) => setPercentage(event.target.value)}
                />
              )}
              <Input
                disabled={!canEdit}
                label={t("finance.common.currency")}
                helperText={t("finance.lateFees.settings.currencyHelp")}
                value={currency}
                maxLength={3}
                dir="ltr"
                error={currencyValid ? undefined : t("finance.lateFees.settings.currencyInvalid")}
                onChange={(event) => setCurrency(event.target.value)}
              />
              <Input
                disabled={!canEdit}
                label={t("finance.lateFees.settings.graceDays")}
                helperText={t("finance.lateFees.settings.graceDaysHelp")}
                inputMode="numeric"
                value={graceDays}
                error={graceValid ? undefined : t("finance.lateFees.settings.graceInvalid")}
                onChange={(event) => setGraceDays(event.target.value)}
              />
              <Select
                disabled={!canEdit}
                label={t("finance.lateFees.settings.recurrence")}
                helperText={t("finance.lateFees.settings.recurrenceHelp")}
                options={recurrenceOptions}
                value={recurrence}
                onChange={setRecurrence}
              />
              <Input
                disabled={!canEdit}
                label={t("finance.lateFees.settings.cap")}
                helperText={t("finance.lateFees.settings.capHelp")}
                inputMode="decimal"
                value={cap}
                error={capValid ? undefined : t("finance.lateFees.settings.amountInvalid")}
                onChange={(event) => setCap(event.target.value)}
              />
            </fieldset>
            <p className="late-fee-settings__note">{t("finance.lateFees.settings.howItWorks")}</p>
            {canEdit ? (
              <div>
                <Button type="submit" loading={save.isPending} disabled={invalid}>
                  {t("finance.lateFees.settings.save")}
                </Button>
              </div>
            ) : null}
          </form>
        </Card.Body>
      </Card>

      <Card as="section" aria-label={t("finance.lateFees.exclusions.title")}>
        <Card.Body>
          <h2 className="late-fee-settings__heading">{t("finance.lateFees.exclusions.title")}</h2>
          <p className="late-fee-settings__note">{t("finance.lateFees.exclusions.intro")}</p>
          {settings.exclusions.length === 0 ? (
            <p>{t("finance.lateFees.exclusions.empty")}</p>
          ) : (
            <ul className="late-fee-settings__exclusions">
              {settings.exclusions.map((exclusion) => (
                <li key={exclusion.id}>
                  <span>
                    <strong>{exclusion.name}</strong> (
                    {t(`finance.lateFees.exclusions.kinds.${exclusion.kind}`)})
                    {exclusion.reason ? ` · ${exclusion.reason}` : ""}
                  </span>
                  {canExclude ? (
                    <Button
                      type="button"
                      variant="danger"
                      loading={
                        removeExclusion.isPending && removeExclusion.variables === exclusion.id
                      }
                      aria-label={t("finance.lateFees.exclusions.removeFor", {
                        name: exclusion.name,
                      })}
                      onClick={() => setRemoving(exclusion)}
                    >
                      {t("finance.lateFees.exclusions.remove")}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}

          {canExclude ? (
            <form className="late-fee-settings__form" onSubmit={handleExclude} noValidate>
              <Select
                label={t("finance.lateFees.exclusions.kind")}
                options={kindOptions}
                value={excludeKind}
                onChange={setExcludeKind}
              />
              {excludeKind === "student" ? (
                <FinanceStudentPicker
                  label={t("finance.common.student")}
                  selected={student ? [student] : []}
                  onChange={(next) => setStudent(next[0] ?? null)}
                />
              ) : (
                <FamilyPickerField value={family} onChange={setFamily} />
              )}
              <Input
                label={t("finance.lateFees.exclusions.reason")}
                value={reason}
                maxLength={500}
                onChange={(event) => setReason(event.target.value)}
              />
              <div>
                <Button
                  type="submit"
                  variant="secondary"
                  loading={addExclusion.isPending}
                  disabled={excludeKind === "student" ? !student : !family}
                >
                  {t("finance.lateFees.exclusions.add")}
                </Button>
              </div>
            </form>
          ) : null}
        </Card.Body>
      </Card>

      <Modal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={t("finance.lateFees.exclusions.confirmTitle", { name: removing?.name ?? "" })}
        description={t("finance.lateFees.exclusions.confirmBody", { name: removing?.name ?? "" })}
      >
        <Modal.Footer>
          <Button type="button" variant="tertiary" onClick={() => setRemoving(null)}>
            {t("finance.lateFees.exclusions.keep")}
          </Button>
          <Button
            type="button"
            variant="danger"
            loading={removeExclusion.isPending}
            onClick={() => {
              if (!removing) return;
              removeExclusion.mutate(removing.id, {
                onSuccess: () => setRemoving(null),
                onError: (error) => {
                  setRemoving(null);
                  show({
                    variant: "error",
                    title: t("finance.lateFees.exclusions.removeError"),
                    description: errorDescription(error),
                  });
                },
              });
            }}
          >
            {t("finance.lateFees.exclusions.confirm")}
          </Button>
        </Modal.Footer>
      </Modal>
    </div>
  );
}
