import { ApiError } from "@studafy/api-client";
import { PERMISSIONS } from "@studafy/constants";
import { Button, Card, Checkbox, Input, Select, useToast } from "@studafy/ui";
import { useEffect, useState } from "react";

import { Loading } from "../../../components/Loading";
import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { FinancePageHeader } from "../shared";

import {
  useEInvoicingSettings,
  useSaveEInvoicingSettings,
  useTestEInvoicingConnection,
} from "./queries";

import "./einvoicing.css";

import type { EInvoicingSettings, UpdateEInvoicingSettingsBody } from "./queries";
import type { SelectOption } from "@studafy/ui";
import type { FormEvent } from "react";

type Environment = EInvoicingSettings["environment"];
type PaymentMethod = EInvoicingSettings["payment_method"];
type ExemptCode = EInvoicingSettings["exempt_category_code"];

const DIGITS = /^\d{1,20}$/;

/**
 * Government e-invoicing (`/portal/finance/settings/einvoicing`): Jordan's JoFotara. Readable with
 * `billing:read`; saving and the connection test need `organization:manageSettings` (the school
 * admin), as the API. Off by default, and a dry run until the school chooses production: in a dry
 * run every invoice is built and checked but nothing is sent. The Client-Id and Secret-Key are
 * write-only: the page only ever shows whether each is set and its last characters.
 */
export default function EInvoicingSettingsPage() {
  const { t } = useTranslation();
  const { show } = useToast();
  const canEdit = usePermissions().has(PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS);
  const query = useEInvoicingSettings();
  const save = useSaveEInvoicingSettings();
  const test = useTestEInvoicingConnection();

  const [enabled, setEnabled] = useState(false);
  const [environment, setEnvironment] = useState<Environment>("dry_run");
  const [tin, setTin] = useState("");
  const [sequence, setSequence] = useState("");
  const [name, setName] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("receivable");
  const [exemptCode, setExemptCode] = useState<ExemptCode>("Z");
  const [clientId, setClientId] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [clearCredentials, setClearCredentials] = useState(false);

  useEffect(() => {
    const settings = query.data;
    if (!settings) return;
    setEnabled(settings.is_enabled);
    setEnvironment(settings.environment);
    setTin(settings.taxpayer_tin ?? "");
    setSequence(settings.income_source_sequence ?? "");
    setName(settings.registration_name ?? "");
    setPaymentMethod(settings.payment_method);
    setExemptCode(settings.exempt_category_code);
    setClientId("");
    setSecretKey("");
    setClearCredentials(false);
  }, [query.data]);

  if (query.isPending) return <Loading />;
  if (query.isError) return <p role="alert">{t("finance.einvoicing.settings.loadError")}</p>;
  const settings = query.data;

  const tinValid = tin.trim() === "" || DIGITS.test(tin.trim());
  const sequenceValid = sequence.trim() === "" || DIGITS.test(sequence.trim());
  const missingForEnable =
    enabled && (tin.trim() === "" || sequence.trim() === "" || name.trim() === "");
  const hasClientId = (settings.client_id_set && !clearCredentials) || clientId.trim() !== "";
  const hasSecretKey = (settings.secret_key_set && !clearCredentials) || secretKey.trim() !== "";
  const missingCredentials =
    enabled && environment === "production" && (!hasClientId || !hasSecretKey);
  const invalid = !tinValid || !sequenceValid || missingForEnable || missingCredentials;

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canEdit || invalid) return;
    const body: UpdateEInvoicingSettingsBody = {
      is_enabled: enabled,
      environment,
      taxpayer_tin: tin.trim() || null,
      income_source_sequence: sequence.trim() || null,
      registration_name: name.trim() || null,
      payment_method: paymentMethod,
      exempt_category_code: exemptCode,
      clear_credentials: clearCredentials,
      ...(clientId.trim() ? { client_id: clientId.trim() } : {}),
      ...(secretKey.trim() ? { secret_key: secretKey.trim() } : {}),
    };
    save.mutate(body, {
      onSuccess: () => show({ variant: "success", title: t("finance.einvoicing.settings.saved") }),
      onError: (error) =>
        show({
          variant: "error",
          title: t("finance.einvoicing.settings.saveError"),
          description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
        }),
    });
  }

  function runTest() {
    test.mutate(undefined, {
      onSuccess: (result) =>
        show({
          variant: result.status === "ok" ? "success" : "warning",
          title: t(`finance.einvoicing.settings.test.${result.status}`),
        }),
      onError: (error) =>
        show({
          variant: "error",
          title: t("finance.einvoicing.settings.test.error"),
          description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
        }),
    });
  }

  const environmentOptions: SelectOption<Environment>[] = [
    { value: "dry_run", label: t("finance.einvoicing.settings.environments.dry_run") },
    { value: "production", label: t("finance.einvoicing.settings.environments.production") },
  ];
  const paymentOptions: SelectOption<PaymentMethod>[] = [
    { value: "receivable", label: t("finance.einvoicing.settings.paymentMethods.receivable") },
    { value: "cash", label: t("finance.einvoicing.settings.paymentMethods.cash") },
  ];
  const exemptOptions: SelectOption<ExemptCode>[] = [
    { value: "Z", label: t("finance.einvoicing.settings.exemptCodes.Z") },
    { value: "O", label: t("finance.einvoicing.settings.exemptCodes.O") },
  ];

  return (
    <div className="einvoicing-settings">
      <FinancePageHeader
        helpTo={helpPath("einvoicing-jofotara")}
        title={t("finance.einvoicing.settings.title")}
        description={t("finance.einvoicing.settings.intro")}
        links={[
          {
            label: t("finance.einvoicing.settings.documentsLink"),
            to: "/portal/finance/einvoices",
          },
        ]}
      />

      {!canEdit ? <p role="note">{t("finance.einvoicing.settings.readOnly")}</p> : null}

      <Card as="section" aria-label={t("finance.einvoicing.settings.title")}>
        <Card.Body>
          <form className="einvoicing-settings__form" onSubmit={handleSubmit} noValidate>
            <fieldset className="einvoicing-settings__fieldset">
              <Checkbox
                disabled={!canEdit}
                label={t("finance.einvoicing.settings.enabled")}
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              <Select
                disabled={!canEdit}
                label={t("finance.einvoicing.settings.environment")}
                helperText={t("finance.einvoicing.settings.environmentHelp")}
                options={environmentOptions}
                value={environment}
                onChange={setEnvironment}
              />
              {environment === "production" ? (
                <p className="einvoicing-settings__warning" role="note">
                  {t("finance.einvoicing.settings.productionWarning")}
                </p>
              ) : null}
            </fieldset>

            <fieldset className="einvoicing-settings__fieldset">
              <legend className="einvoicing-settings__legend">
                {t("finance.einvoicing.settings.taxpayer")}
              </legend>
              <Input
                disabled={!canEdit}
                label={t("finance.einvoicing.settings.tin")}
                inputMode="numeric"
                dir="ltr"
                value={tin}
                maxLength={20}
                error={tinValid ? undefined : t("finance.einvoicing.settings.digitsOnly")}
                onChange={(event) => setTin(event.target.value)}
              />
              <Input
                disabled={!canEdit}
                label={t("finance.einvoicing.settings.sequence")}
                helperText={t("finance.einvoicing.settings.sequenceHelp")}
                inputMode="numeric"
                dir="ltr"
                value={sequence}
                maxLength={20}
                error={sequenceValid ? undefined : t("finance.einvoicing.settings.digitsOnly")}
                onChange={(event) => setSequence(event.target.value)}
              />
              <Input
                disabled={!canEdit}
                label={t("finance.einvoicing.settings.registrationName")}
                value={name}
                maxLength={200}
                onChange={(event) => setName(event.target.value)}
              />
              <Select
                disabled={!canEdit}
                label={t("finance.einvoicing.settings.paymentMethod")}
                helperText={t("finance.einvoicing.settings.paymentMethodHelp")}
                options={paymentOptions}
                value={paymentMethod}
                onChange={setPaymentMethod}
              />
              <Select
                disabled={!canEdit}
                label={t("finance.einvoicing.settings.exemptCode")}
                helperText={t("finance.einvoicing.settings.exemptCodeHelp")}
                options={exemptOptions}
                value={exemptCode}
                onChange={setExemptCode}
              />
              <p className="einvoicing-settings__note">
                {t(`finance.einvoicing.settings.track.${settings.tax_track}`)}
              </p>
            </fieldset>

            <fieldset className="einvoicing-settings__fieldset">
              <legend className="einvoicing-settings__legend">
                {t("finance.einvoicing.settings.credentials")}
              </legend>
              <p className="einvoicing-settings__note">
                {t("finance.einvoicing.settings.credentialsHelp")}
              </p>
              <Input
                disabled={!canEdit}
                label={t("finance.einvoicing.settings.clientId")}
                helperText={
                  settings.client_id_set
                    ? t("finance.einvoicing.settings.storedAs", { mask: settings.client_id_mask })
                    : t("finance.einvoicing.settings.notSet")
                }
                autoComplete="off"
                dir="ltr"
                value={clientId}
                maxLength={200}
                onChange={(event) => setClientId(event.target.value)}
              />
              <Input
                disabled={!canEdit}
                type="password"
                label={t("finance.einvoicing.settings.secretKey")}
                helperText={
                  settings.secret_key_set
                    ? t("finance.einvoicing.settings.storedAs", { mask: settings.secret_key_mask })
                    : t("finance.einvoicing.settings.notSet")
                }
                autoComplete="new-password"
                dir="ltr"
                value={secretKey}
                maxLength={500}
                onChange={(event) => setSecretKey(event.target.value)}
              />
              {settings.client_id_set || settings.secret_key_set ? (
                <Checkbox
                  disabled={!canEdit}
                  label={t("finance.einvoicing.settings.clearCredentials")}
                  checked={clearCredentials}
                  onChange={(event) => setClearCredentials(event.target.checked)}
                />
              ) : null}
            </fieldset>

            {missingForEnable ? (
              <p className="sf-field__error" role="alert">
                {t("finance.einvoicing.settings.needTaxpayer")}
              </p>
            ) : null}
            {missingCredentials ? (
              <p className="sf-field__error" role="alert">
                {t("finance.einvoicing.settings.needCredentials")}
              </p>
            ) : null}
            {settings.enabled_from ? (
              <p className="einvoicing-settings__note">
                {t("finance.einvoicing.settings.enabledFrom", { date: settings.enabled_from })}
              </p>
            ) : null}

            {canEdit ? (
              <div className="einvoicing-settings__actions">
                <Button type="submit" loading={save.isPending} disabled={invalid}>
                  {t("finance.einvoicing.settings.save")}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  loading={test.isPending}
                  disabled={!settings.client_id_set || !settings.secret_key_set}
                  onClick={runTest}
                >
                  {t("finance.einvoicing.settings.testConnection")}
                </Button>
              </div>
            ) : null}
          </form>
        </Card.Body>
      </Card>
    </div>
  );
}
