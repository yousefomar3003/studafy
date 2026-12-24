import { ApiError } from "@studafy/api-client";
import { Button, Card, Checkbox, Select, Table, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { useLocalizedName, useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { FinancePageHeader, FinanceToolbar } from "../shared";

import { useMoney } from "./labels";
import { useCreateStaffProfile } from "./mutations";
import { NextStep } from "./NextStep";
import { PersonFields, personBodyFrom, personDraftFrom, personDraftValid } from "./PersonFields";
import {
  ProfileFields,
  profileBodyFrom,
  profileDraftFrom,
  profileDraftValid,
} from "./ProfileFields";
import {
  fetchPayrollSettings,
  fetchStaffCandidates,
  fetchStaffProfiles,
  payrollKeys,
} from "./queries";
import { SalaryFields, salaryBodyFrom, salaryDraftFrom, salaryDraftValid } from "./SalaryFields";

import "./payroll.css";

import type { PayrollSettings } from "./queries";
import type { FormEvent } from "react";

/**
 * Staff on payroll (`/portal/finance/payroll/staff`), gated by `payroll:manage`. Anyone with a
 * staff account at the school can be added, and so can someone with no account at all ("Add staff
 * without an account": a bus driver, cleaner, guard), named here; runs pay both alike and finance
 * prints the payslips of those who cannot sign in. A salary is kept with the date it applies from,
 * so a raise never changes a payslip already issued.
 */
export default function PayrollStaffPage() {
  const { t } = useTranslation();
  const localName = useLocalizedName();
  const money = useMoney();
  const [searchParams] = useSearchParams();
  const [includeInactive, setIncludeInactive] = useState(false);
  // `?add=1` (the payroll page's "Add staff to payroll" step) opens the form straight away.
  const [adding, setAdding] = useState<"account" | "no_account" | null>(() =>
    searchParams.get("add") === "1" ? "account" : null,
  );

  const settings = useQuery({ queryKey: payrollKeys.settings, queryFn: fetchPayrollSettings });
  const profiles = useQuery({
    queryKey: payrollKeys.staff(includeInactive),
    queryFn: () => fetchStaffProfiles(includeInactive),
  });

  return (
    <div className="payroll">
      <FinancePageHeader
        helpTo={helpPath("payroll-setup")}
        title={t("payroll.staff.title")}
        description={t("payroll.staff.intro")}
        backTo="/portal/finance/payroll"
        links={[
          { label: t("payroll.nav.runs"), to: "/portal/finance/payroll" },
          { label: t("payroll.nav.settings"), to: "/portal/finance/payroll/settings" },
        ]}
        primaryAction={
          !adding && settings.data
            ? { label: t("payroll.staff.add"), onClick: () => setAdding("account") }
            : undefined
        }
        secondaryActions={
          !adding && settings.data
            ? [
                {
                  label: t("payroll.staff.addWithoutAccount"),
                  onClick: () => setAdding("no_account"),
                },
              ]
            : []
        }
      />

      {adding && settings.data ? (
        <AddStaffForm
          key={adding}
          settings={settings.data}
          withAccount={adding === "account"}
          onDone={() => setAdding(null)}
        />
      ) : null}

      {!adding && profiles.isSuccess && profiles.data.length === 0 && !includeInactive ? (
        // The header's "Add a staff member" is the step; the page has one main button.
        <NextStep title={t("payroll.staff.emptyTitle")}>{t("payroll.staff.emptyBody")}</NextStep>
      ) : null}

      <div>
        <FinanceToolbar>
          <Checkbox
            label={t("payroll.staff.includeInactive")}
            checked={includeInactive}
            onChange={(event) => setIncludeInactive(event.target.checked)}
          />
        </FinanceToolbar>

        <div className="finance-table">
          <Table caption={t("payroll.staff.listTitle")}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t("payroll.columns.name")}</Table.HeaderCell>
                <Table.HeaderCell>{t("payroll.columns.jobTitle")}</Table.HeaderCell>
                <Table.HeaderCell>{t("payroll.columns.employeeNumber")}</Table.HeaderCell>
                <Table.HeaderCell>{t("payroll.columns.basic")}</Table.HeaderCell>
                <Table.HeaderCell>{t("payroll.columns.startDate")}</Table.HeaderCell>
                <Table.HeaderCell>{t("payroll.columns.status")}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body
              columnCount={6}
              loading={profiles.isPending}
              empty={profiles.isError ? t("payroll.staff.loadError") : t("payroll.staff.empty")}
            >
              {(profiles.data ?? []).map((profile) => (
                <Table.Row key={profile.id}>
                  <Table.Cell>
                    <Link to={`/portal/finance/payroll/staff/${profile.id}`}>
                      {localName(profile.staff_name, profile.full_name_ar)}
                    </Link>
                    {profile.has_account ? null : (
                      <span className="payroll__note"> · {t("payroll.staff.noAccount")}</span>
                    )}
                  </Table.Cell>
                  <Table.Cell>{profile.job_title ?? "—"}</Table.Cell>
                  <Table.Cell>{profile.employee_number}</Table.Cell>
                  <Table.Cell>
                    <span className="payroll__amount">
                      {profile.current_salary
                        ? money(
                            profile.current_salary.basic_minor,
                            profile.current_salary.currency,
                            profile.current_salary.currency_minor_unit,
                          )
                        : "—"}
                    </span>
                  </Table.Cell>
                  <Table.Cell>{profile.start_date}</Table.Cell>
                  <Table.Cell>
                    {profile.is_active ? t("payroll.staff.active") : t("payroll.staff.inactive")}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </div>
      </div>
    </div>
  );
}

function AddStaffForm({
  settings,
  withAccount,
  onDone,
}: {
  settings: PayrollSettings;
  /** A staff user picked from the candidates, or someone with no account, named here. */
  withAccount: boolean;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { show } = useToast();
  const create = useCreateStaffProfile();
  const candidates = useQuery({
    queryKey: payrollKeys.candidates,
    queryFn: fetchStaffCandidates,
    enabled: withAccount,
  });
  const minorUnit = settings.currency_minor_unit;
  const [userId, setUserId] = useState("");
  const [person, setPerson] = useState(() => personDraftFrom());
  const [profile, setProfile] = useState(() => profileDraftFrom());
  const [salary, setSalary] = useState(() => salaryDraftFrom(null, minorUnit));

  const valid =
    (!withAccount || userId !== "") &&
    personDraftValid(person, withAccount) &&
    profileDraftValid(profile) &&
    salaryDraftValid(salary, minorUnit);
  const title = withAccount
    ? t("payroll.staff.addTitle")
    : t("payroll.staff.addWithoutAccountTitle");

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    create.mutate(
      {
        ...(withAccount ? { user_id: userId } : {}),
        ...personBodyFrom(person, withAccount),
        ...profileBodyFrom(profile),
        salary: salaryBodyFrom({ ...salary, effectiveFrom: profile.startDate }, minorUnit),
      },
      {
        onSuccess: () => {
          show({ variant: "success", title: t("payroll.staff.addedToast") });
          onDone();
        },
        onError: (error) =>
          show({
            variant: "error",
            title: t("payroll.staff.addError"),
            description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
          }),
      },
    );
  }

  const options = (candidates.data ?? []).map((candidate) => ({
    value: candidate.user_id,
    label: candidate.email ? `${candidate.staff_name} (${candidate.email})` : candidate.staff_name,
  }));

  return (
    <Card as="section" aria-label={title}>
      <Card.Body>
        <form className="payroll__form" onSubmit={handleSubmit}>
          <h2>{title}</h2>
          {withAccount ? (
            candidates.isSuccess && options.length === 0 ? (
              <p className="payroll__note">{t("payroll.staff.noCandidates")}</p>
            ) : (
              <Select
                label={t("payroll.staff.person")}
                placeholder={t("payroll.staff.personPlaceholder")}
                required
                value={userId || undefined}
                options={options}
                onChange={setUserId}
              />
            )
          ) : (
            <p className="payroll__note">{t("payroll.staff.withoutAccountIntro")}</p>
          )}
          <PersonFields draft={person} onChange={setPerson} withAccount={withAccount} />
          <ProfileFields draft={profile} onChange={setProfile} />
          <SalaryFields
            draft={salary}
            onChange={setSalary}
            currency={settings.currency}
            minorUnit={minorUnit}
          />
          <div className="payroll__actions">
            <Button type="button" variant="secondary" onClick={onDone}>
              {t("payroll.common.cancel")}
            </Button>
            <Button type="submit" loading={create.isPending} disabled={!valid}>
              {t("payroll.staff.save")}
            </Button>
          </div>
        </form>
      </Card.Body>
    </Card>
  );
}
