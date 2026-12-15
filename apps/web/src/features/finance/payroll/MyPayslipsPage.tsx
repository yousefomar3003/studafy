import { Table } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";

import { useAuth } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { holdsStaffRole } from "../../records/queries";

import { useMoney, useMonthLabel } from "./labels";
import { PdfButton } from "./PdfButton";
import { fetchOwnPayslipPdf, fetchOwnPayslips, payrollKeys } from "./queries";

import "./payroll.css";

/**
 * "My payslips" (`/account/payslips`): the signed-in member of staff's own payslips, once finance
 * has approved the month. No permission beyond holding a staff role, the way the rest of
 * `/account` is the caller's own; the API (`GET /api/me/payslips`) and the database's row security
 * return only the caller's own lines.
 */
export default function MyPayslipsPage() {
  const { t } = useTranslation();
  const { roles } = useAuth();
  const money = useMoney();
  const monthLabel = useMonthLabel();
  const isStaff = holdsStaffRole(roles);
  const payslips = useQuery({
    queryKey: payrollKeys.ownPayslips,
    queryFn: fetchOwnPayslips,
    enabled: isStaff,
  });

  return (
    <div className="payroll">
      <div>
        <h1>{t("payroll.mine.title")}</h1>
        <p>{t("payroll.mine.intro")}</p>
      </div>
      {!isStaff ? (
        <p role="status">{t("payroll.mine.notStaff")}</p>
      ) : (
        <div className="payroll__table-wrap">
          <Table caption={t("payroll.mine.title")}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t("payroll.columns.month")}</Table.HeaderCell>
                <Table.HeaderCell>{t("payroll.columns.gross")}</Table.HeaderCell>
                <Table.HeaderCell>{t("payroll.columns.deductions")}</Table.HeaderCell>
                <Table.HeaderCell>{t("payroll.columns.net")}</Table.HeaderCell>
                <Table.HeaderCell>{t("payroll.columns.status")}</Table.HeaderCell>
                <Table.HeaderCell>{t("payroll.columns.actions")}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body
              columnCount={6}
              loading={payslips.isPending}
              empty={payslips.isError ? t("payroll.mine.loadError") : t("payroll.mine.empty")}
            >
              {(payslips.data ?? []).map((payslip) => {
                const format = (minor: number) =>
                  money(minor, payslip.currency, payslip.currency_minor_unit);
                return (
                  <Table.Row key={payslip.id}>
                    <Table.Cell>{monthLabel(payslip.period)}</Table.Cell>
                    <Table.Cell>
                      <span className="payroll__amount">{format(payslip.gross_minor)}</span>
                    </Table.Cell>
                    <Table.Cell>
                      <span className="payroll__amount">{format(payslip.deductions_minor)}</span>
                    </Table.Cell>
                    <Table.Cell>
                      <span className="payroll__amount">{format(payslip.net_minor)}</span>
                    </Table.Cell>
                    <Table.Cell>
                      {payslip.paid_on
                        ? t("payroll.mine.paidOn", { date: payslip.paid_on })
                        : t("payroll.mine.approved")}
                    </Table.Cell>
                    <Table.Cell>
                      <PdfButton
                        variant="tertiary"
                        label={t("payroll.mine.open")}
                        fetchPdf={(locale) => fetchOwnPayslipPdf(payslip.id, locale)}
                      />
                    </Table.Cell>
                  </Table.Row>
                );
              })}
            </Table.Body>
          </Table>
        </div>
      )}
    </div>
  );
}
