import { ApiError } from "@studafy/api-client";
import { Button, Card, Checkbox, Table, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router-dom";

import { Loading } from "../../../components/Loading";
import { useLocalizedName, useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { todayIsoDate } from "../queries";
import { FinancePageHeader } from "../shared";

import { useMoney } from "./labels";
import { useAddSalaryVersion, useUpdateStaffProfile } from "./mutations";
import { PersonFields, personBodyFrom, personDraftFrom, personDraftValid } from "./PersonFields";
import {
  ProfileFields,
  profileBodyFrom,
  profileDraftFrom,
  profileDraftValid,
} from "./ProfileFields";
import { fetchPayrollSettings, fetchStaffProfile, payrollKeys, payItemLabel } from "./queries";
import { SalaryFields, salaryBodyFrom, salaryDraftFrom, salaryDraftValid } from "./SalaryFields";

import "./payroll.css";

import type { PayrollSalaryVersion, PayrollStaffProfileDetail } from "./queries";
import type { FormEvent } from "react";

/**
 * One person on payroll (`/portal/finance/payroll/staff/:profileId`), gated by `payroll:manage`:
 * their details, the salary in effect and its history. A salary change is a new dated version;
 * runs use the version in effect at the month's end, and payslips already issued keep theirs.
 */
export default function PayrollStaffDetailPage() {
  const { t } = useTranslation();
  const localName = useLocalizedName();
  const { profileId = "" } = useParams<{ profileId: string }>();
  const query = useQuery({
    queryKey: payrollKeys.profile(profileId),
    queryFn: () => fetchStaffProfile(profileId),
    enabled: profileId !== "",
  });
  const settings = useQuery({ queryKey: payrollKeys.settings, queryFn: fetchPayrollSettings });

  if (query.isPending) return <Loading />;
  if (query.isError || !query.data) return <p role="alert">{t("payroll.staff.loadError")}</p>;
  const profile = query.data;

  return (
    <div className="payroll">
      <FinancePageHeader
        helpTo={helpPath("payroll-setup")}
        // `full_name_ar` is set only for someone with no account; `staff_name` covers everyone.
        title={localName(profile.staff_name, profile.full_name_ar)}
        description={[profile.employee_number, profile.job_title, profile.email]
          .filter(Boolean)
          .join(" · ")}
        backTo="/portal/finance/payroll/staff"
      />

      {profile.has_account ? null : (
        <p className="payroll__note">{t("payroll.person.noAccountNote")}</p>
      )}

      <ProfileForm key={`${profile.id}-${profile.is_active}`} profile={profile} />

      {settings.data ? (
        <SalaryChangeForm
          profile={profile}
          currency={settings.data.currency}
          minorUnit={settings.data.currency_minor_unit}
        />
      ) : null}

      <SalaryHistory
        history={profile.salary_history.filter(
          (version): version is PayrollSalaryVersion => version !== null,
        )}
      />
    </div>
  );
}

function ProfileForm({ profile }: { profile: PayrollStaffProfileDetail }) {
  const { t } = useTranslation();
  const { show } = useToast();
  const update = useUpdateStaffProfile(profile.id);
  const [draft, setDraft] = useState(() => profileDraftFrom(profile));
  const [person, setPerson] = useState(() => personDraftFrom(profile));
  const [active, setActive] = useState(profile.is_active);
  const valid = profileDraftValid(draft) && personDraftValid(person, profile.has_account);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    update.mutate(
      {
        ...personBodyFrom(person, profile.has_account),
        ...profileBodyFrom(draft),
        is_active: active,
      },
      {
        onSuccess: () => show({ variant: "success", title: t("payroll.profile.savedToast") }),
        onError: (error) =>
          show({
            variant: "error",
            title: t("payroll.profile.saveError"),
            description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
          }),
      },
    );
  }

  return (
    <Card as="section" aria-label={t("payroll.profile.title")}>
      <Card.Body>
        <form className="payroll__form" onSubmit={handleSubmit}>
          <h2>{t("payroll.profile.title")}</h2>
          <PersonFields draft={person} onChange={setPerson} withAccount={profile.has_account} />
          <ProfileFields draft={draft} onChange={setDraft} />
          <Checkbox
            label={t("payroll.profile.active")}
            checked={active}
            onChange={(event) => setActive(event.target.checked)}
          />
          <p className="payroll__note">{t("payroll.profile.activeHelp")}</p>
          <div>
            <Button type="submit" loading={update.isPending} disabled={!valid}>
              {t("payroll.profile.save")}
            </Button>
          </div>
        </form>
      </Card.Body>
    </Card>
  );
}

function SalaryChangeForm({
  profile,
  currency,
  minorUnit,
}: {
  profile: PayrollStaffProfileDetail;
  currency: string;
  minorUnit: number;
}) {
  const { t } = useTranslation();
  const { show } = useToast();
  const add = useAddSalaryVersion(profile.id);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() =>
    salaryDraftFrom(profile.current_salary, minorUnit, todayIsoDate()),
  );

  const valid = draft.effectiveFrom !== "" && salaryDraftValid(draft, minorUnit);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    add.mutate(salaryBodyFrom(draft, minorUnit), {
      onSuccess: () => {
        show({ variant: "success", title: t("payroll.salary.savedToast") });
        setOpen(false);
      },
      onError: (error) =>
        show({
          variant: "error",
          title: t("payroll.salary.saveError"),
          description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
        }),
    });
  }

  return (
    <Card as="section" aria-label={t("payroll.salary.changeTitle")}>
      <Card.Body>
        {open ? (
          <form className="payroll__form" onSubmit={handleSubmit}>
            <h2>{t("payroll.salary.changeTitle")}</h2>
            <p className="payroll__note">{t("payroll.salary.changeHelp")}</p>
            <SalaryFields
              draft={draft}
              onChange={setDraft}
              currency={currency}
              minorUnit={minorUnit}
              showEffectiveFrom
            />
            <div className="payroll__actions">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                {t("payroll.common.cancel")}
              </Button>
              <Button type="submit" loading={add.isPending} disabled={!valid}>
                {t("payroll.salary.save")}
              </Button>
            </div>
          </form>
        ) : (
          <div className="payroll__actions">
            <h2>{t("payroll.salary.changeTitle")}</h2>
            <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
              {t("payroll.salary.change")}
            </Button>
          </div>
        )}
      </Card.Body>
    </Card>
  );
}

function SalaryHistory({ history }: { history: readonly PayrollSalaryVersion[] }) {
  const { t } = useTranslation();
  const money = useMoney();
  const describe = (version: PayrollSalaryVersion) =>
    [
      ...version.allowances.map((component) => ({ component, code: component.code })),
      ...version.deductions.map((component) => ({ component, code: "recurring" })),
    ]
      .map(({ component, code }) => {
        const name = payItemLabel({ code, label: component.label, amount_minor: 0 }, t);
        const value =
          component.percent !== null
            ? `${component.percent}%`
            : money(component.amount_minor ?? 0, version.currency, version.currency_minor_unit);
        return `${name}: ${value}`;
      })
      .join(" · ");

  return (
    <div className="finance-table">
      <Table caption={t("payroll.salary.historyTitle")}>
        <Table.Header>
          <Table.Row>
            <Table.HeaderCell>{t("payroll.salary.effectiveFrom")}</Table.HeaderCell>
            <Table.HeaderCell>{t("payroll.columns.basic")}</Table.HeaderCell>
            <Table.HeaderCell>{t("payroll.salary.components")}</Table.HeaderCell>
            <Table.HeaderCell>{t("payroll.codes.income_tax")}</Table.HeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body columnCount={4} empty={t("payroll.salary.noHistory")}>
          {history.map((version) => (
            <Table.Row key={version.id}>
              <Table.Cell>{version.effective_from}</Table.Cell>
              <Table.Cell>
                <span className="payroll__amount">
                  {money(version.basic_minor, version.currency, version.currency_minor_unit)}
                </span>
              </Table.Cell>
              <Table.Cell>{describe(version) || "—"}</Table.Cell>
              <Table.Cell>
                <span className="payroll__amount">
                  {money(version.income_tax_minor, version.currency, version.currency_minor_unit)}
                </span>
              </Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table>
    </div>
  );
}
