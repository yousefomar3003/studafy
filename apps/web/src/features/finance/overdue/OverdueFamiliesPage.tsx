import { PERMISSIONS } from "@studafy/constants";
import { Button, DataGrid, Input, Modal, Select, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";

import { TileLink, ViewOnlyNote, useViewOnly } from "../../../components/ViewOnly";
import { usePermissions } from "../../../lib/auth";
import { useFormatters, useTranslation } from "../../../lib/i18n";
import { collectOffsetPages, excelRows, majorAmount } from "../export/excel";
import { ExcelExportButton } from "../export/ExcelExportButton";
import { MoneyLines } from "../families/family-format";
import { useSendReminder } from "../families/queries";

import {
  fetchOverdueFamiliesPage,
  isOverdueBucket,
  isOverdueYearScope,
  OVERDUE_BUCKETS,
  OVERDUE_EXPORT_PAGE_SIZE,
  OVERDUE_KEY,
  OVERDUE_PAGE_SIZE,
  recentlyReminded,
  useRemindFamilies,
} from "./queries";

import "./overdue.css";

import type {
  OverdueBucket,
  OverdueFamily,
  OverdueFilters,
  OverdueSort,
  OverdueYearScope,
} from "./queries";
import type { ExcelColumn } from "../export/excel";
import type { BulkReminderResult, FamilyBalance, FamilySendResult } from "../families/queries";
import type { DataGridColumn, SelectOption } from "@studafy/ui";
import type { TFunction } from "i18next";

/** The family's main contact: the primary guardian, else the first one. */
function contactOf(family: OverdueFamily) {
  return family.guardians.find((guardian) => guardian.is_primary) ?? family.guardians[0] ?? null;
}

function reminderToast(t: TFunction, family: OverdueFamily, result: FamilySendResult) {
  if (result.status === "sent") {
    return {
      variant: "success" as const,
      title: t("finance.overdue.remindedFamily", { family: family.display_name }),
      description: [
        t("finance.families.detail.reminderSent", { count: result.delivered }),
        result.suppressed > 0
          ? t("finance.families.detail.suppressed", { count: result.suppressed })
          : null,
      ]
        .filter(Boolean)
        .join(" "),
    };
  }
  return {
    variant: "warning" as const,
    title: t(`finance.families.detail.notSent.${result.status}`),
  };
}

function bulkToast(t: TFunction, result: BulkReminderResult) {
  return {
    variant: "success" as const,
    title: t("finance.families.bulk.sentTitle", { count: result.sent }),
    description: [
      t("finance.families.bulk.sentDetail", {
        guardians: result.delivered,
        skipped: result.recently_reminded,
      }),
      result.remaining > 0
        ? t("finance.families.bulk.remaining", { remaining: result.remaining })
        : null,
    ]
      .filter(Boolean)
      .join(" "),
  };
}

/** One sheet row per family and currency, so every amount is a number Excel can add up. */
function overdueExcelColumns(
  t: TFunction,
): ExcelColumn<{ family: OverdueFamily; balance: FamilyBalance | null }>[] {
  return [
    { header: t("finance.overdue.columns.family"), cell: ({ family }) => family.display_name },
    {
      header: t("finance.overdue.columns.children"),
      cell: ({ family }) => family.children.map((child) => child.name).join(", "),
    },
    {
      header: t("finance.overdue.columns.admissionNumbers"),
      cell: ({ family }) => family.children.map((child) => child.admission_number).join(", "),
    },
    {
      header: t("finance.overdue.columns.guardian"),
      cell: ({ family }) => contactOf(family)?.name,
    },
    { header: t("finance.overdue.columns.phone"), cell: ({ family }) => contactOf(family)?.phone },
    { header: t("finance.overdue.columns.email"), cell: ({ family }) => contactOf(family)?.email },
    { header: t("finance.common.currency"), cell: ({ balance }) => balance?.currency },
    {
      header: t("finance.overdue.columns.overdue"),
      cell: ({ balance }) =>
        balance ? majorAmount(balance.overdue_minor, balance.currency_minor_unit) : null,
    },
    {
      header: t("finance.overdue.columns.outstanding"),
      cell: ({ balance }) =>
        balance ? majorAmount(balance.outstanding_minor, balance.currency_minor_unit) : null,
    },
    {
      header: t("finance.carryOver.previousYearsBalance"),
      cell: ({ balance }) =>
        balance
          ? majorAmount(balance.previous_years_outstanding_minor, balance.currency_minor_unit)
          : null,
    },
    {
      header: t("finance.overdue.columns.oldestDue"),
      cell: ({ family }) => family.oldest_overdue_due_date,
    },
    { header: t("finance.overdue.columns.daysOverdue"), cell: ({ family }) => family.days_overdue },
    {
      header: t("finance.overdue.columns.lastReminder"),
      cell: ({ family }) => family.last_reminder_at?.slice(0, 10),
    },
  ];
}

/**
 * Overdue fees (`/portal/finance/overdue`): every family that owes money past its due date, from
 * the invoices the school issued (`GET /api/finance/families?balance=overdue`), one row per family
 * with its children, the guardian to call, what is overdue per currency, how long the oldest
 * invoice has waited and when the family was last reminded. Finance (`billing:update`) reminds a
 * family, the selected families, or every overdue family; the API's 24-hour rule skips any family
 * already reminded. Drill-through target of the finance home's aging chart (`?bucket=range1..4`)
 * and overdue tile.
 */
export default function OverdueFamiliesPage() {
  const { t } = useTranslation();
  const { formatDate } = useFormatters();
  const { show } = useToast();
  const permissions = usePermissions();
  // On the admin's view-only finance pages the list is for following, not for reminding.
  const viewOnly = useViewOnly();
  const canManage = permissions.has(PERMISSIONS.BILLING_UPDATE) && !viewOnly;
  const [searchParams, setSearchParams] = useSearchParams();
  const bucketParam = searchParams.get("bucket");
  const bucket: OverdueBucket | "" = isOverdueBucket(bucketParam) ? bucketParam : "";
  const yearsParam = searchParams.get("years");
  const yearScope: OverdueYearScope | "" = isOverdueYearScope(yearsParam) ? yearsParam : "";

  const [search, setSearch] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [sort, setSort] = useState<OverdueSort>("overdue");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirmAll, setConfirmAll] = useState(false);
  const [remindingId, setRemindingId] = useState<string | null>(null);

  const filters: OverdueFilters = { search, sort, bucket, yearScope };
  const query = useQuery({
    queryKey: [...OVERDUE_KEY, filters, offset],
    queryFn: () => fetchOverdueFamiliesPage(filters, offset),
  });
  const items = query.data?.items ?? [];
  const total = query.data?.total ?? 0;

  const reminder = useSendReminder();
  const remindMany = useRemindFamilies();

  function resetPage() {
    setOffset(0);
    setSelected(new Set());
  }

  function changeYearScope(next: OverdueYearScope | "") {
    const params = new URLSearchParams(searchParams);
    if (next) params.set("years", next);
    else params.delete("years");
    setSearchParams(params, { replace: true });
    resetPage();
  }

  function changeBucket(next: OverdueBucket | "") {
    const params = new URLSearchParams(searchParams);
    if (next) params.set("bucket", next);
    else params.delete("bucket");
    setSearchParams(params, { replace: true });
    resetPage();
  }

  function remindOne(family: OverdueFamily) {
    setRemindingId(family.id);
    reminder.mutate(family.id, {
      onSuccess: (result) => show(reminderToast(t, family, result)),
      onError: () => show({ variant: "error", title: t("finance.families.sendError") }),
      onSettled: () => setRemindingId(null),
    });
  }

  function remind(familyIds?: readonly string[]) {
    remindMany.mutate(familyIds, {
      onSuccess: (result) => {
        setConfirmAll(false);
        setSelected(new Set());
        show(bulkToast(t, result));
      },
      onError: () => show({ variant: "error", title: t("finance.families.bulk.error") }),
    });
  }

  async function buildExcel() {
    const { items: families, truncated } = await collectOffsetPages((from) =>
      fetchOverdueFamiliesPage(filters, from, OVERDUE_EXPORT_PAGE_SIZE),
    );
    const rows = families.flatMap(
      (family): { family: OverdueFamily; balance: FamilyBalance | null }[] => {
        const owed = family.balances.filter((balance) => balance.overdue_minor > 0);
        return owed.length > 0
          ? owed.map((balance) => ({ family, balance }))
          : [{ family, balance: null }];
      },
    );
    return { rows: excelRows(overdueExcelColumns(t), rows), truncated };
  }

  const sortOptions: SelectOption<OverdueSort>[] = [
    { value: "overdue", label: t("finance.overdue.sort.amount") },
    { value: "oldest_due", label: t("finance.overdue.sort.age") },
  ];
  const bucketOptions: SelectOption<OverdueBucket | "">[] = [
    { value: "", label: t("finance.overdue.buckets.all") },
    ...OVERDUE_BUCKETS.map((value) => ({ value, label: t(`finance.overdue.buckets.${value}`) })),
  ];

  const yearScopeOptions: SelectOption<OverdueYearScope | "">[] = [
    { value: "", label: t("finance.carryOver.scope.all") },
    { value: "previous_years", label: t("finance.carryOver.scope.previous_years") },
    { value: "current_year", label: t("finance.carryOver.scope.current_year") },
  ];

  const columns: DataGridColumn<OverdueFamily>[] = [
    {
      id: "family",
      header: t("finance.overdue.columns.family"),
      renderCell: (row) => (
        <TileLink to={`/portal/finance/families/${row.id}`}>{row.display_name}</TileLink>
      ),
    },
    {
      id: "children",
      header: t("finance.overdue.columns.children"),
      renderCell: (row) =>
        row.children.length === 0 ? (
          "—"
        ) : (
          <span className="overdue-children">
            {row.children.map((child) => (
              <TileLink key={child.student_id} to={`/portal/finance/students/${child.student_id}`}>
                {child.name}
              </TileLink>
            ))}
          </span>
        ),
    },
    {
      id: "guardian",
      header: t("finance.overdue.columns.guardian"),
      renderCell: (row) => {
        const contact = contactOf(row);
        if (!contact) return "—";
        return (
          <span className="overdue-contact">
            <span>{contact.name}</span>
            {contact.phone ? (
              <a href={`tel:${contact.phone.replace(/[^\d+]/g, "")}`} dir="ltr">
                {contact.phone}
              </a>
            ) : contact.email ? (
              <a href={`mailto:${contact.email}`}>{contact.email}</a>
            ) : null}
          </span>
        );
      },
    },
    {
      id: "overdue",
      header: t("finance.overdue.columns.overdue"),
      align: "end",
      renderCell: (row) => (
        <span className="overdue-amount">
          <MoneyLines balances={row.balances} field="overdue" />
        </span>
      ),
    },
    {
      id: "previousYears",
      header: t("finance.carryOver.previousYearsBalance"),
      align: "end",
      renderCell: (row) => (
        <MoneyLines balances={row.balances} field="previous_years_outstanding" />
      ),
    },
    {
      id: "oldestDue",
      header: t("finance.overdue.columns.oldestDue"),
      renderCell: (row) =>
        row.oldest_overdue_due_date
          ? t("finance.overdue.dueAge", {
              date: row.oldest_overdue_due_date,
              count: row.days_overdue ?? 0,
            })
          : "—",
    },
    {
      id: "lastReminder",
      header: t("finance.overdue.columns.lastReminder"),
      renderCell: (row) =>
        row.last_reminder_at ? formatDate(new Date(row.last_reminder_at)) : "—",
    },
    ...(canManage
      ? [
          {
            id: "actions",
            header: t("finance.overdue.columns.actions"),
            renderCell: (row: OverdueFamily) => {
              const blocked = recentlyReminded(row.last_reminder_at);
              return (
                <Button
                  type="button"
                  variant="tertiary"
                  loading={remindingId === row.id}
                  disabled={blocked || (remindingId !== null && remindingId !== row.id)}
                  title={blocked ? t("finance.overdue.remindedRecently") : undefined}
                  aria-label={t("finance.overdue.remindFamily", { family: row.display_name })}
                  onClick={() => remindOne(row)}
                >
                  {t("finance.overdue.remind")}
                </Button>
              );
            },
          },
        ]
      : []),
  ];

  const from = total === 0 ? 0 : offset + 1;
  const to = offset + items.length;

  return (
    <>
      <div className="overdue-header">
        <div>
          <h1>{t("finance.overdue.title")}</h1>
          <p>{t("finance.overdue.intro")}</p>
          <ViewOnlyNote>{t("finance.dashboard.viewOnly")}</ViewOnlyNote>
        </div>
        <div className="overdue-actions">
          <ExcelExportButton
            filenameBase="overdue-families"
            sheetName={t("finance.overdue.title")}
            build={buildExcel}
            disabled={total === 0}
          />
          {canManage ? (
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={selected.size === 0}
                loading={remindMany.isPending && !confirmAll}
                onClick={() => remind([...selected])}
              >
                {t("finance.overdue.remindSelected", { selected: selected.size })}
              </Button>
              <Button type="button" onClick={() => setConfirmAll(true)} disabled={total === 0}>
                {t("finance.families.bulk.button")}
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <form
        className="overdue-toolbar"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(searchInput);
          resetPage();
        }}
      >
        <Input
          label={t("finance.overdue.search")}
          type="search"
          value={searchInput}
          placeholder={t("finance.overdue.searchPlaceholder")}
          onChange={(event) => setSearchInput(event.target.value)}
          onBlur={() => {
            if (searchInput !== search) {
              setSearch(searchInput);
              resetPage();
            }
          }}
        />
        <Select
          label={t("finance.overdue.sort.label")}
          options={sortOptions}
          value={sort}
          onChange={(next) => {
            setSort(next);
            resetPage();
          }}
        />
        <Select
          label={t("finance.overdue.buckets.label")}
          options={bucketOptions}
          value={bucket}
          onChange={changeBucket}
        />
        <Select
          label={t("finance.carryOver.scope.label")}
          options={yearScopeOptions}
          value={yearScope}
          onChange={changeYearScope}
        />
      </form>

      <DataGrid
        caption={t("finance.overdue.caption")}
        columns={columns}
        rows={items}
        getRowId={(row) => row.id}
        getRowLabel={(row) => row.display_name}
        selectable={canManage}
        selectedRowIds={selected}
        onSelectedRowIdsChange={setSelected}
        loading={query.isPending}
        empty={
          query.isError
            ? t("finance.overdue.loadError")
            : search || bucket || yearScope
              ? t("finance.overdue.noMatches")
              : t("finance.overdue.empty")
        }
      />

      <div className="overdue-pagination">
        <p className="overdue-pagination__range" aria-live="polite">
          {total > 0 ? t("finance.overdue.range", { from, to, total }) : null}
        </p>
        <Button
          variant="secondary"
          disabled={offset === 0}
          onClick={() => {
            setOffset(Math.max(0, offset - OVERDUE_PAGE_SIZE));
            setSelected(new Set());
          }}
        >
          {t("finance.common.previous")}
        </Button>
        <Button
          variant="secondary"
          disabled={offset + items.length >= total}
          onClick={() => {
            setOffset(offset + OVERDUE_PAGE_SIZE);
            setSelected(new Set());
          }}
        >
          {t("finance.common.next")}
        </Button>
      </div>

      <Modal
        open={confirmAll}
        onClose={() => setConfirmAll(false)}
        title={t("finance.families.bulk.confirmTitle")}
        description={t("finance.families.bulk.confirmBody")}
      >
        <Modal.Footer>
          <Button type="button" variant="tertiary" onClick={() => setConfirmAll(false)}>
            {t("finance.common.cancel")}
          </Button>
          <Button type="button" loading={remindMany.isPending} onClick={() => remind()}>
            {t("finance.families.bulk.confirm")}
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}
