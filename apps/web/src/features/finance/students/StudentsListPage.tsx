import { Button, DataGrid, Input, Select, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { useFormatters, useTranslation } from "../../../lib/i18n";
import { buildXlsx, downloadXlsx } from "../../../lib/xlsx-write";
import { familiesAreaPath } from "../families/area";
import { FamiliesAreaTabs } from "../families/FamiliesAreaTabs";
import { GuardianContact } from "../families/family-format";
import { FinancialHoldTag } from "../financial-hold/FinancialHoldBadge";
import { useStudentHolds } from "../financial-hold/queries";

import {
  fetchAllStudentAccounts,
  fetchStudentAccountOptions,
  fetchStudentAccountsPage,
  STUDENT_ACCOUNTS_KEY,
  STUDENT_ACCOUNTS_PAGE_SIZE,
} from "./queries";

import "./students-list.css";

import type {
  StudentAccount,
  StudentAccountBalance,
  StudentAccountFilters,
  StudentStatusFilter,
} from "./queries";
import type { DataGridColumn, SelectOption } from "@studafy/ui";
import type { TFunction } from "i18next";

const INITIAL_FILTERS: StudentAccountFilters = {
  search: "",
  gradeLevelId: "",
  sectionId: "",
  balance: "",
  status: "",
  sort: "name",
};

const STATUSES: Exclude<StudentStatusFilter, "">[] = [
  "enrolled",
  "applicant",
  "suspended",
  "withdrawn",
  "graduated",
  "archived",
];

/** One line per currency with something owed; money is never summed across currencies. */
function moneyLines(
  balances: readonly StudentAccountBalance[],
  field: "outstanding" | "overdue",
): string[] {
  return balances
    .filter((balance) => balance[`${field}_minor`] > 0)
    .map((balance) => `${balance[field]} ${balance.currency}`);
}

function primaryGuardian(row: StudentAccount) {
  return row.guardians.find((guardian) => guardian.is_primary) ?? row.guardians[0] ?? null;
}

function classLabel(t: TFunction, row: StudentAccount): string {
  if (!row.grade_level_name) return t("finance.studentsList.notPlaced");
  return row.section_name
    ? t("finance.studentsList.gradeSection", {
        grade: row.grade_level_name,
        section: row.section_name,
      })
    : row.grade_level_name;
}

/**
 * Students (`/portal/finance/families/students`, a tab of Families & students), gated by
 * `billing:read`: every student with their class
 * this year, their family and the guardian to call (phone first), what they owe and what is past
 * due, per currency, and when they last paid. Search covers names, admission numbers and guardians'
 * phones; a row opens the student's account. The list, as filtered, downloads as an Excel sheet.
 * It reads `GET /api/finance/student-accounts`, which serves identity and contact columns only, so
 * finance staff (no `student:read`) can use it.
 */
export default function StudentsListPage() {
  const { t, i18n } = useTranslation();
  const { formatNumber } = useFormatters();
  const { show } = useToast();
  const [filters, setFilters] = useState<StudentAccountFilters>(INITIAL_FILTERS);
  const [searchInput, setSearchInput] = useState("");
  const [offset, setOffset] = useState(0);
  const [exporting, setExporting] = useState(false);

  const query = useQuery({
    queryKey: [...STUDENT_ACCOUNTS_KEY, "list", filters, offset],
    queryFn: () => fetchStudentAccountsPage(filters, offset),
  });
  const options = useQuery({
    queryKey: [...STUDENT_ACCOUNTS_KEY, "options"],
    queryFn: fetchStudentAccountOptions,
  });
  const items = query.data?.items ?? [];
  const total = query.data?.total ?? 0;
  // The school's financial hold (000289) for the students on this page; nothing while it is off.
  const holds = useStudentHolds(items.map((item) => item.id));

  function update(next: Partial<StudentAccountFilters>) {
    setFilters((current) => ({ ...current, ...next }));
    setOffset(0);
  }

  const grades = options.data?.grade_levels ?? [];
  const sections = grades
    .filter((grade) => !filters.gradeLevelId || grade.id === filters.gradeLevelId)
    .flatMap((grade) =>
      grade.sections.map((section) => ({
        value: section.id,
        label: t("finance.studentsList.gradeSection", { grade: grade.name, section: section.name }),
      })),
    );

  const gradeOptions: SelectOption<string>[] = [
    { value: "", label: t("finance.studentsList.filters.allGrades") },
    ...grades.map((grade) => ({ value: grade.id, label: grade.name })),
  ];
  const sectionOptions: SelectOption<string>[] = [
    { value: "", label: t("finance.studentsList.filters.allSections") },
    ...sections,
  ];
  const balanceOptions: SelectOption<StudentAccountFilters["balance"]>[] = [
    { value: "", label: t("finance.studentsList.filters.allBalances") },
    { value: "outstanding", label: t("finance.studentsList.filters.outstanding") },
    { value: "overdue", label: t("finance.studentsList.filters.overdue") },
  ];
  const statusOptions: SelectOption<StudentStatusFilter>[] = [
    { value: "", label: t("finance.studentsList.filters.allStatuses") },
    ...STATUSES.map((status) => ({
      value: status,
      label: t(`finance.studentAccount.status.${status}`),
    })),
  ];
  const sortOptions: SelectOption<StudentAccountFilters["sort"]>[] = [
    { value: "name", label: t("finance.studentsList.filters.sortName") },
    { value: "outstanding", label: t("finance.studentsList.filters.sortOutstanding") },
  ];

  const columns: DataGridColumn<StudentAccount>[] = [
    {
      id: "student",
      header: t("finance.studentsList.columns.student"),
      renderCell: (row) => (
        <div className="students-list__cell">
          <Link to={`/portal/finance/students/${row.id}`}>{row.name}</Link>
          <FinancialHoldTag hold={holds.data?.holds.get(row.id)} />
          <span className="students-list__muted">
            {row.admission_number}
            {row.status !== "enrolled"
              ? ` · ${t(`finance.studentAccount.status.${row.status}`, row.status)}`
              : ""}
          </span>
        </div>
      ),
    },
    {
      id: "class",
      header: t("finance.studentsList.columns.class"),
      renderCell: (row) => classLabel(t, row),
    },
    {
      id: "family",
      header: t("finance.studentsList.columns.family"),
      renderCell: (row) =>
        row.family_id ? (
          <Link to={`/portal/finance/families/${row.family_id}`}>{row.family_name}</Link>
        ) : (
          <Link to={familiesAreaPath("unlinked")}>{t("finance.studentAccount.noFamily")}</Link>
        ),
    },
    {
      id: "guardian",
      header: t("finance.studentsList.columns.guardian"),
      renderCell: (row) => {
        const guardian = primaryGuardian(row);
        if (!guardian) return "—";
        return (
          <div className="students-list__cell">
            <GuardianContact guardian={{ ...guardian, email: null }} />
            {!guardian.phone ? (
              <span className="students-list__muted">{t("finance.families.detail.noPhone")}</span>
            ) : null}
          </div>
        );
      },
    },
    {
      id: "outstanding",
      header: t("finance.studentsList.columns.outstanding"),
      align: "end",
      renderCell: (row) => <MoneyCell lines={moneyLines(row.balances, "outstanding")} />,
    },
    {
      id: "overdue",
      header: t("finance.studentsList.columns.overdue"),
      align: "end",
      renderCell: (row) => {
        const lines = moneyLines(row.balances, "overdue");
        return lines.length > 0 ? (
          <span className="students-list__overdue">
            <MoneyCell lines={lines} />
          </span>
        ) : (
          "—"
        );
      },
    },
    {
      id: "lastPayment",
      header: t("finance.studentsList.columns.lastPayment"),
      renderCell: (row) => row.last_payment_date ?? "—",
    },
  ];

  async function exportExcel() {
    setExporting(true);
    try {
      const rows = await fetchAllStudentAccounts(filters);
      const header = [
        t("finance.studentsList.columns.student"),
        t("finance.studentsList.export.admissionNumber"),
        t("finance.studentsList.export.status"),
        t("finance.studentsList.columns.class"),
        t("finance.studentsList.columns.family"),
        t("finance.studentsList.columns.guardian"),
        t("finance.studentsList.export.phones"),
        t("finance.studentsList.columns.outstanding"),
        t("finance.studentsList.columns.overdue"),
        t("finance.studentsList.columns.lastPayment"),
      ];
      const body = rows.map((row) => [
        row.name,
        row.admission_number,
        t(`finance.studentAccount.status.${row.status}`, row.status),
        classLabel(t, row),
        row.family_name ?? "",
        primaryGuardian(row)?.name ?? "",
        row.guardians
          .map((guardian) => guardian.phone?.trim())
          .filter(Boolean)
          .join(", "),
        moneyLines(row.balances, "outstanding").join(" + "),
        moneyLines(row.balances, "overdue").join(" + "),
        row.last_payment_date ?? "",
      ]);
      downloadXlsx(
        buildXlsx({
          name: t("finance.studentsList.title"),
          rows: [header, ...body],
          rightToLeft: i18n.dir() === "rtl",
        }),
        `students-${new Date().toISOString().slice(0, 10)}.xlsx`,
      );
    } catch {
      show({ variant: "error", title: t("finance.studentsList.export.error") });
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <FamiliesAreaTabs />
      <div className="students-list__header">
        <div>
          <h2>{t("finance.studentsList.title")}</h2>
          <p>{t("finance.studentsList.intro")}</p>
        </div>
        <Button
          variant="secondary"
          loading={exporting}
          disabled={total === 0}
          onClick={() => void exportExcel()}
        >
          {t("finance.studentsList.export.button")}
        </Button>
      </div>

      <form
        className="students-list__toolbar"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          update({ search: searchInput });
        }}
      >
        <Input
          label={t("finance.studentsList.filters.search")}
          type="search"
          value={searchInput}
          placeholder={t("finance.studentsList.filters.searchPlaceholder")}
          onChange={(event) => setSearchInput(event.target.value)}
          onBlur={() => update({ search: searchInput })}
        />
        <Select
          label={t("finance.studentsList.filters.grade")}
          options={gradeOptions}
          value={filters.gradeLevelId}
          onChange={(gradeLevelId) => update({ gradeLevelId, sectionId: "" })}
        />
        <Select
          label={t("finance.studentsList.filters.section")}
          options={sectionOptions}
          value={filters.sectionId}
          onChange={(sectionId) => update({ sectionId })}
        />
        <Select
          label={t("finance.studentsList.filters.balance")}
          options={balanceOptions}
          value={filters.balance}
          onChange={(balance) => update({ balance })}
        />
        <Select
          label={t("finance.studentsList.filters.status")}
          options={statusOptions}
          value={filters.status}
          onChange={(status) => update({ status })}
        />
        <Select
          label={t("finance.studentsList.filters.sort")}
          options={sortOptions}
          value={filters.sort}
          onChange={(sort) => update({ sort })}
        />
      </form>

      {query.data ? (
        <p className="students-list__muted" role="status">
          {t("finance.studentsList.count", { count: total, total: formatNumber(total) })}
        </p>
      ) : null}

      <DataGrid
        caption={t("finance.studentsList.caption")}
        columns={columns}
        rows={items}
        getRowId={(row) => row.id}
        getRowLabel={(row) => row.name}
        loading={query.isPending}
        empty={
          query.isError ? t("finance.studentsList.loadError") : t("finance.studentsList.empty")
        }
      />

      <div className="students-list__pagination">
        <Button
          variant="secondary"
          disabled={offset === 0}
          onClick={() => setOffset(Math.max(0, offset - STUDENT_ACCOUNTS_PAGE_SIZE))}
        >
          {t("finance.common.previous")}
        </Button>
        <Button
          variant="secondary"
          disabled={offset + items.length >= total}
          onClick={() => setOffset(offset + STUDENT_ACCOUNTS_PAGE_SIZE)}
        >
          {t("finance.common.next")}
        </Button>
      </div>
    </>
  );
}

function MoneyCell({ lines }: { lines: string[] }) {
  if (lines.length === 0) return <>—</>;
  return (
    <span className="students-list__money">
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </span>
  );
}
