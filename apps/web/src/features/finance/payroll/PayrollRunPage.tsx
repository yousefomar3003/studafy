import { ApiError } from "@studafy/api-client";
import { Button, Card, Input, Modal, Select, Table, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router-dom";

import { Loading } from "../../../components/Loading";
import { localizedName, useLocale, useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { todayIsoDate } from "../queries";
import { ExportExcelButton, FinancePageHeader, FinanceToolbar } from "../shared";

import { bankTransferTable, payrollReference, registerTable, socialSecurityTable } from "./exports";
import { RUN_STATUS_TONE, useMoney, useMonthLabel } from "./labels";
import { LineDialog } from "./LineDialog";
import { useMarkPayrollPaid, usePayrollRunAction } from "./mutations";
import { PdfButton } from "./PdfButton";
import {
  fetchPayrollLedger,
  fetchPayrollRun,
  fetchPayslipSettings,
  fetchRunPayslipsPdf,
  payrollKeys,
} from "./queries";

import "./payroll.css";

import type { RunAction } from "./mutations";
import type { PayrollRunDetail } from "./queries";
import type { FormEvent } from "react";

type Confirm = Exclude<RunAction, "recalculate">;

/**
 * One payroll month (`/portal/finance/payroll/runs/:runId`), gated by `payroll:manage`.
 *
 * Draft: adjust each person's days and one-off items, recalculate from the current salaries.
 * Approve: posts one journal entry (salaries and the employer's contributions against what is now
 * owed to staff, to social security and to other payees); staff see their payslips then or once
 * the month is paid, as the payslip settings choose (the confirmation says which).
 * Unapprove cancels that journal; it is refused once the run is paid. Mark paid: posts the bank
 * payment clearing Payroll Payable.
 */
export default function PayrollRunPage() {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { runId = "" } = useParams<{ runId: string }>();
  const { show } = useToast();
  const money = useMoney();
  const monthLabel = useMonthLabel();
  const action = usePayrollRunAction(runId);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [paying, setPaying] = useState(false);
  const [lineId, setLineId] = useState<string | null>(null);

  const query = useQuery({
    queryKey: payrollKeys.run(runId),
    queryFn: () => fetchPayrollRun(runId),
    enabled: runId !== "",
  });
  const payslipSettings = useQuery({
    queryKey: payrollKeys.payslipSettings,
    queryFn: fetchPayslipSettings,
  });

  if (query.isPending) return <Loading />;
  if (query.isError || !query.data) return <p role="alert">{t("payroll.run.loadError")}</p>;

  const run = query.data;
  const format = (minor: number) => money(minor, run.currency, run.currency_minor_unit);
  const month = monthLabel(run.period);
  const openLine = run.lines.find((line) => line.id === lineId);
  const hasLines = run.lines.length > 0;

  function runAction(next: RunAction) {
    action.mutate(next, {
      onSuccess: () => {
        setConfirm(null);
        show({ variant: "success", title: t(`payroll.run.done.${next}`) });
      },
      onError: (error) =>
        show({
          variant: "error",
          title: t("payroll.run.actionError"),
          description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
        }),
    });
  }

  const excelBase = `payroll-${run.period}`;
  // What approving or unapproving means for staff, under the school's payslip settings.
  const visibility = payslipSettings.data?.staff_visibility;
  const staffNote =
    confirm === "approve" && visibility
      ? t(`payroll.run.staffSee.${visibility}`)
      : confirm === "unapprove" && visibility === "approved"
        ? t("payroll.run.staffSee.unapprove")
        : "";

  return (
    <div className="payroll">
      <FinancePageHeader
        helpTo={helpPath("run-payroll")}
        title={t("payroll.run.title", { month })}
        badge={
          <span className="payroll-status" data-tone={RUN_STATUS_TONE[run.status]}>
            {t(`payroll.status.${run.status}`)}
          </span>
        }
        description={run.status === "draft" ? t("payroll.run.draftHint") : undefined}
        backTo="/portal/finance/payroll"
        secondaryActions={
          run.status === "draft"
            ? [
                {
                  label: t("payroll.run.recalculate"),
                  loading: action.isPending && action.variables === "recalculate",
                  onClick: () => runAction("recalculate"),
                },
              ]
            : []
        }
        moreActions={
          run.status === "draft"
            ? [
                {
                  label: t("payroll.run.cancel"),
                  danger: true,
                  onClick: () => setConfirm("cancel"),
                },
              ]
            : run.status === "approved"
              ? [
                  {
                    label: t("payroll.run.unapprove"),
                    danger: true,
                    onClick: () => setConfirm("unapprove"),
                  },
                ]
              : []
        }
        primaryAction={
          run.status === "draft"
            ? {
                label: t("payroll.run.approve"),
                disabled: !hasLines,
                onClick: () => setConfirm("approve"),
              }
            : run.status === "approved"
              ? { label: t("payroll.run.markPaid"), onClick: () => setPaying(true) }
              : undefined
        }
      />

      <Card as="section" aria-label={t("payroll.run.summary")}>
        <Card.Body>
          <dl className="payroll__summary">
            <div>
              <dt>{t("payroll.columns.staff")}</dt>
              <dd>{run.employee_count}</dd>
            </div>
            <div>
              <dt>{t("payroll.columns.gross")}</dt>
              <dd>{format(run.gross_minor)}</dd>
            </div>
            <div>
              <dt>{t("payroll.columns.deductions")}</dt>
              <dd>{format(run.deductions_minor)}</dd>
            </div>
            <div>
              <dt>{t("payroll.columns.net")}</dt>
              <dd>{format(run.net_minor)}</dd>
            </div>
            <div>
              <dt>{t("payroll.columns.employer")}</dt>
              <dd>{format(run.employer_minor)}</dd>
            </div>
            <div>
              <dt>{t("payroll.run.postingDate")}</dt>
              <dd>{run.posting_date}</dd>
            </div>
            {run.erpnext_accrual_entry ? (
              <div>
                <dt>{t("payroll.run.accrualEntry")}</dt>
                <dd>{run.erpnext_accrual_entry}</dd>
              </div>
            ) : null}
            {run.approved_by_name ? (
              <div>
                <dt>{t("payroll.run.approvedBy")}</dt>
                <dd>{run.approved_by_name}</dd>
              </div>
            ) : null}
            {run.erpnext_payment_entry ? (
              <div>
                <dt>{t("payroll.run.paymentEntry")}</dt>
                <dd>{run.erpnext_payment_entry}</dd>
              </div>
            ) : null}
            {run.paid_on ? (
              <div>
                <dt>{t("payroll.run.paidOn")}</dt>
                <dd>{run.paid_on}</dd>
              </div>
            ) : null}
            {run.payment_reference ? (
              <div>
                <dt>{t("payroll.run.reference")}</dt>
                <dd>{run.payment_reference}</dd>
              </div>
            ) : null}
          </dl>
        </Card.Body>
      </Card>

      <div>
        {/* The month's files, then printing every payslip: the list's actions, in the kit's order. */}
        {run.status !== "cancelled" && hasLines ? (
          <FinanceToolbar
            actions={
              <>
                <ExportExcelButton
                  filenameBase={`${excelBase}-register`}
                  undated
                  sheetName={t("payroll.excel.registerSheet")}
                  label={t("payroll.run.registerExcel")}
                  build={() => registerTable(run, t)}
                />
                <ExportExcelButton
                  filenameBase={`${excelBase}-bank-transfer`}
                  undated
                  sheetName={t("payroll.excel.bankSheet")}
                  label={t("payroll.run.bankExcel")}
                  build={() => bankTransferTable(run, t)}
                />
                <ExportExcelButton
                  filenameBase={`${excelBase}-social-security`}
                  undated
                  sheetName={t("payroll.excel.socialSecuritySheet")}
                  label={t("payroll.run.socialSecurityExcel")}
                  build={() => socialSecurityTable(run, t, locale)}
                />
                <PdfButton
                  label={t("payroll.run.allPayslips")}
                  fetchPdf={(locale) => fetchRunPayslipsPdf(run.id, locale)}
                />
              </>
            }
          />
        ) : null}
        <div className="finance-table">
          <Table caption={t("payroll.run.linesTitle")}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t("payroll.columns.name")}</Table.HeaderCell>
                <Table.HeaderCell>{t("payroll.columns.daysPaid")}</Table.HeaderCell>
                <Table.HeaderCell>{t("payroll.columns.gross")}</Table.HeaderCell>
                <Table.HeaderCell>{t("payroll.columns.deductions")}</Table.HeaderCell>
                <Table.HeaderCell>{t("payroll.columns.net")}</Table.HeaderCell>
                <Table.HeaderCell>{t("payroll.columns.employer")}</Table.HeaderCell>
                <Table.HeaderCell>{t("payroll.columns.actions")}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body columnCount={7} empty={t("payroll.run.noLines")}>
              {run.lines.map((line) => (
                <Table.Row key={line.id}>
                  <Table.Cell>
                    {localizedName(locale, line.staff_name, line.staff_name_ar)}
                    <span className="payroll__note"> · {line.employee_number}</span>
                    {line.user_id === null ? (
                      // No Studafy account: they never see the payslip in the app, so it is printed.
                      <span className="payroll__note"> · {t("payroll.run.printOnly")}</span>
                    ) : null}
                  </Table.Cell>
                  <Table.Cell>
                    {t("payroll.line.daysOf", { days: line.days_paid, of: line.days_in_period })}
                  </Table.Cell>
                  <Table.Cell>
                    <span className="payroll__amount">{format(line.gross_minor)}</span>
                  </Table.Cell>
                  <Table.Cell>
                    <span className="payroll__amount">{format(line.deductions_minor)}</span>
                  </Table.Cell>
                  <Table.Cell>
                    <span className="payroll__amount">{format(line.net_minor)}</span>
                  </Table.Cell>
                  <Table.Cell>
                    <span className="payroll__amount">{format(line.employer_minor)}</span>
                  </Table.Cell>
                  <Table.Cell>
                    <div className="payroll__actions">
                      <Button type="button" variant="tertiary" onClick={() => setLineId(line.id)}>
                        {run.status === "draft"
                          ? t("payroll.run.editLine")
                          : t("payroll.run.viewLine")}
                      </Button>
                      {run.status !== "cancelled" ? (
                        <PdfButton
                          variant="tertiary"
                          label={t("payroll.run.payslip")}
                          fetchPdf={(locale) => fetchRunPayslipsPdf(run.id, locale, line.id)}
                        />
                      ) : null}
                    </div>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </div>
      </div>

      <JournalPreview run={run} format={format} />

      {openLine ? <LineDialog run={run} line={openLine} onClose={() => setLineId(null)} /> : null}

      {confirm ? (
        <Modal
          open
          onClose={() => setConfirm(null)}
          title={t(`payroll.run.confirm.${confirm}.title`, { month })}
          description={[
            t(`payroll.run.confirm.${confirm}.body`, {
              net: format(run.net_minor),
              employer: format(run.employer_minor),
            }),
            staffNote,
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <Modal.Footer>
            <Button type="button" variant="secondary" onClick={() => setConfirm(null)}>
              {t("payroll.common.back")}
            </Button>
            <Button
              type="button"
              // Cancelling or unapproving the month undoes work: the danger style, like the button
              // that opened this dialog.
              variant={confirm === "approve" ? "primary" : "danger"}
              loading={action.isPending}
              onClick={() => runAction(confirm)}
            >
              {t(`payroll.run.confirm.${confirm}.action`)}
            </Button>
          </Modal.Footer>
        </Modal>
      ) : null}

      {paying ? <MarkPaidDialog run={run} onClose={() => setPaying(false)} /> : null}
    </div>
  );
}

function JournalPreview({
  run,
  format,
}: {
  run: PayrollRunDetail;
  format: (minor: number) => string;
}) {
  const { t } = useTranslation();
  if (run.journal.length === 0) return null;
  const debit = run.journal.reduce((sum, line) => sum + line.debit_minor, 0);
  const credit = run.journal.reduce((sum, line) => sum + line.credit_minor, 0);
  return (
    <section className="payroll" aria-label={t("payroll.run.journalTitle")}>
      <div>
        <h2>{t("payroll.run.journalTitle")}</h2>
        <p className="payroll__note">
          {run.erpnext_accrual_entry
            ? t("payroll.run.journalPosted", { entry: run.erpnext_accrual_entry })
            : t("payroll.run.journalPreview")}
        </p>
      </div>
      <div className="finance-table">
        <Table caption={t("payroll.run.journalTitle")}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t("payroll.columns.account")}</Table.HeaderCell>
              <Table.HeaderCell>{t("payroll.columns.debit")}</Table.HeaderCell>
              <Table.HeaderCell>{t("payroll.columns.credit")}</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body columnCount={3}>
            {run.journal.map((line) => (
              <Table.Row key={line.key}>
                <Table.Cell>{line.account_name}</Table.Cell>
                <Table.Cell>
                  <span className="payroll__amount">
                    {line.debit_minor ? format(line.debit_minor) : ""}
                  </span>
                </Table.Cell>
                <Table.Cell>
                  <span className="payroll__amount">
                    {line.credit_minor ? format(line.credit_minor) : ""}
                  </span>
                </Table.Cell>
              </Table.Row>
            ))}
            <Table.Row>
              <Table.Cell>{t("payroll.excel.total")}</Table.Cell>
              <Table.Cell>
                <span className="payroll__amount">{format(debit)}</span>
              </Table.Cell>
              <Table.Cell>
                <span className="payroll__amount">{format(credit)}</span>
              </Table.Cell>
            </Table.Row>
          </Table.Body>
        </Table>
      </div>
    </section>
  );
}

/** Records that the salaries left the bank: posts the payment journal clearing Payroll Payable. */
function MarkPaidDialog({ run, onClose }: { run: PayrollRunDetail; onClose: () => void }) {
  const { t } = useTranslation();
  const { show } = useToast();
  const pay = useMarkPayrollPaid(run.id);
  const ledger = useQuery({ queryKey: payrollKeys.ledger, queryFn: fetchPayrollLedger });
  const [paidOn, setPaidOn] = useState(todayIsoDate);
  const [account, setAccount] = useState("");
  const [reference, setReference] = useState(() => payrollReference(run));

  const accounts = ledger.data?.payment_accounts ?? [];
  const chosen = account || ledger.data?.default_payment_account || "";

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) return;
    pay.mutate(
      {
        paid_on: paidOn,
        payment_account: chosen || undefined,
        reference: reference.trim() || undefined,
      },
      {
        onSuccess: () => {
          show({ variant: "success", title: t("payroll.run.done.pay") });
          onClose();
        },
        onError: (error) =>
          show({
            variant: "error",
            title: t("payroll.run.actionError"),
            description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
          }),
      },
    );
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("payroll.pay.title")}
      description={t("payroll.pay.intro")}
    >
      <form onSubmit={handleSubmit}>
        <Modal.Body>
          <div className="payroll__form">
            <Input
              label={t("payroll.pay.paidOn")}
              type="date"
              required
              value={paidOn}
              onChange={(event) => setPaidOn(event.target.value)}
            />
            {accounts.length > 0 ? (
              <Select
                label={t("payroll.pay.account")}
                value={chosen || undefined}
                placeholder={t("payroll.pay.accountPlaceholder")}
                options={accounts.map((option) => ({
                  value: option.name,
                  label: option.account_name,
                }))}
                onChange={setAccount}
              />
            ) : (
              <p className="payroll__note">
                {ledger.isPending ? t("payroll.common.loading") : t("payroll.pay.accountDefault")}
              </p>
            )}
            <Input
              label={t("payroll.pay.reference")}
              helperText={t("payroll.pay.referenceHelp")}
              value={reference}
              maxLength={140}
              onChange={(event) => setReference(event.target.value)}
            />
          </div>
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t("payroll.common.cancel")}
          </Button>
          <Button type="submit" loading={pay.isPending}>
            {t("payroll.pay.submit")}
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}
