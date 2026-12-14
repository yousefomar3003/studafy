import { api } from "../../../lib/api";
import { useTranslation } from "../../../lib/i18n";
import { collectOffsetPages, excelRows, majorAmount } from "../export/excel";
import { ExcelExportButton } from "../export/ExcelExportButton";

import type { FamilyBalance, FamilyFilters, FinanceFamily } from "./queries";
import type { ExcelColumn } from "../export/excel";
import type { TFunction } from "i18next";

/** The largest page the API serves. */
const EXPORT_PAGE_SIZE = 100;

async function fetchFamiliesForExport(filters: FamilyFilters, offset: number) {
  const { data } = await api.GET("/api/finance/families", {
    params: {
      query: {
        search: filters.search.trim() || undefined,
        min_children: filters.siblingsOnly ? 2 : undefined,
        balance: filters.balance || undefined,
        sort: filters.sort,
        limit: EXPORT_PAGE_SIZE,
        offset,
      },
    },
  });
  return { items: (data?.families ?? []) as FinanceFamily[], total: data?.total ?? 0 };
}

interface FamilyLine {
  family: FinanceFamily;
  balance: FamilyBalance | null;
}

function amount(balance: FamilyBalance | null, field: "billed" | "outstanding" | "overdue") {
  return balance ? majorAmount(balance[`${field}_minor`], balance.currency_minor_unit) : null;
}

function familyColumns(t: TFunction): ExcelColumn<FamilyLine>[] {
  const contact = (family: FinanceFamily) =>
    family.guardians.find((guardian) => guardian.is_primary) ?? family.guardians[0];
  return [
    { header: t("finance.families.columns.family"), cell: ({ family }) => family.display_name },
    {
      header: t("finance.families.columns.children"),
      cell: ({ family }) => family.children.map((child) => child.name).join(", "),
    },
    {
      header: t("finance.overdue.columns.admissionNumbers"),
      cell: ({ family }) => family.children.map((child) => child.admission_number).join(", "),
    },
    { header: t("finance.overdue.columns.guardian"), cell: ({ family }) => contact(family)?.name },
    { header: t("finance.overdue.columns.phone"), cell: ({ family }) => contact(family)?.phone },
    { header: t("finance.overdue.columns.email"), cell: ({ family }) => contact(family)?.email },
    { header: t("finance.common.currency"), cell: ({ balance }) => balance?.currency },
    {
      header: t("finance.families.detail.billed"),
      cell: ({ balance }) => amount(balance, "billed"),
    },
    {
      header: t("finance.families.columns.outstanding"),
      cell: ({ balance }) => amount(balance, "outstanding"),
    },
    {
      header: t("finance.families.columns.overdue"),
      cell: ({ balance }) => amount(balance, "overdue"),
    },
    {
      header: t("finance.families.columns.lastPayment"),
      cell: ({ family }) => family.last_payment_date,
    },
    {
      header: t("finance.families.columns.lastReminder"),
      cell: ({ family }) => family.last_reminder_at?.slice(0, 10),
    },
  ];
}

/**
 * The families list as an Excel file, with the list's current filters: one row per family and
 * currency, so each amount is a number a spreadsheet can add up.
 */
export function FamiliesExcelButton({ filters }: { filters: FamilyFilters }) {
  const { t } = useTranslation();

  async function build() {
    const { items, truncated } = await collectOffsetPages((offset) =>
      fetchFamiliesForExport(filters, offset),
    );
    const lines = items.flatMap((family): FamilyLine[] =>
      family.balances.length > 0
        ? family.balances.map((balance) => ({ family, balance }))
        : [{ family, balance: null }],
    );
    return { rows: excelRows(familyColumns(t), lines), truncated };
  }

  return (
    <ExcelExportButton
      filenameBase="families"
      sheetName={t("finance.families.list.title")}
      build={build}
    />
  );
}
