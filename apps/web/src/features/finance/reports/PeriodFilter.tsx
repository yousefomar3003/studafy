import { Select } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { useTranslation } from "../../../lib/i18n";
import { ACADEMIC_YEARS_KEY, fetchAcademicYears } from "../fees/queries";
import { useIsolate } from "../shared";

import { FISCAL_YEARS_QUERY_KEY, fetchFiscalYears } from "./statements";

import type { SelectOption } from "@studafy/ui";

export interface PeriodValue {
  /** "fy:<name>", "ay:<id>" or "custom". */
  preset: string;
  fromDate: string;
  toDate: string;
}

export interface PeriodFilterProps {
  idPrefix: string;
  value: PeriodValue;
  onChange: (value: PeriodValue) => void;
}

/**
 * The period a statement covers: one of ERPNext's fiscal years, one of the school's academic years
 * (September to August, say) or any two dates. Picking a year fills the dates; editing a date makes
 * the period custom. Starts on the fiscal year the school's today is in.
 */
export function PeriodFilter({ idPrefix, value, onChange }: PeriodFilterProps) {
  const { t } = useTranslation();
  const isolate = useIsolate();
  const fiscal = useQuery({
    queryKey: FISCAL_YEARS_QUERY_KEY,
    queryFn: fetchFiscalYears,
    staleTime: 10 * 60_000,
  });
  const academic = useQuery({
    queryKey: ACADEMIC_YEARS_KEY,
    queryFn: fetchAcademicYears,
    staleTime: 10 * 60_000,
  });

  const fiscalYears = fiscal.data?.fiscal_years ?? [];
  const academicYears = academic.data ?? [];

  // The first time the fiscal years arrive, start on the current one.
  useEffect(() => {
    if (value.preset !== "" || !fiscal.data) return;
    const current =
      fiscal.data.fiscal_years.find((year) => year.name === fiscal.data.current) ??
      fiscal.data.fiscal_years[0];
    if (current) {
      onChange({
        preset: `fy:${current.name}`,
        fromDate: current.year_start_date,
        toDate: current.year_end_date,
      });
    }
  }, [fiscal.data, onChange, value.preset]);

  const options: SelectOption<string>[] = [
    ...fiscalYears.map((year) => ({
      value: `fy:${year.name}`,
      label: t("financeReports.statements.period.fiscalYear", { name: isolate(year.name) }),
    })),
    ...academicYears.map((year) => ({
      value: `ay:${year.id}`,
      label: t("financeReports.statements.period.academicYear", {
        name: isolate(year.name || year.code),
      }),
    })),
    { value: "custom", label: t("financeReports.statements.period.custom") },
  ];

  function choose(preset: string) {
    if (preset.startsWith("fy:")) {
      const year = fiscalYears.find((candidate) => `fy:${candidate.name}` === preset);
      if (year) {
        onChange({ preset, fromDate: year.year_start_date, toDate: year.year_end_date });
        return;
      }
    }
    if (preset.startsWith("ay:")) {
      const year = academicYears.find((candidate) => `ay:${candidate.id}` === preset);
      if (year) {
        onChange({ preset, fromDate: year.starts_on, toDate: year.ends_on });
        return;
      }
    }
    onChange({ ...value, preset: "custom" });
  }

  return (
    <>
      <Select
        label={t("financeReports.statements.period.label")}
        options={options}
        value={value.preset || undefined}
        placeholder={t("financeReports.statements.period.loading")}
        onChange={choose}
        disabled={fiscal.isPending}
        helperText={fiscal.isError ? t("financeReports.statements.period.loadError") : undefined}
      />
      <div className="sf-field">
        <label htmlFor={`${idPrefix}-from`}>{t("financeReports.reports.filters.fromDate")}</label>
        <input
          id={`${idPrefix}-from`}
          type="date"
          value={value.fromDate}
          onChange={(event) =>
            onChange({ ...value, preset: "custom", fromDate: event.target.value })
          }
          required
        />
      </div>
      <div className="sf-field">
        <label htmlFor={`${idPrefix}-to`}>{t("financeReports.reports.filters.toDate")}</label>
        <input
          id={`${idPrefix}-to`}
          type="date"
          value={value.toDate}
          onChange={(event) => onChange({ ...value, preset: "custom", toDate: event.target.value })}
          required
        />
      </div>
    </>
  );
}
