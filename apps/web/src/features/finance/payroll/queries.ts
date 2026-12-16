import { api } from "../../../lib/api";

import type { components } from "@studafy/api-client";

export type PayrollSettings = components["schemas"]["FinancePayrollSettings"];
export type PayrollSettingsBody = components["schemas"]["FinancePayrollSettingsBody"];
export type PayrollStatutoryRule = components["schemas"]["FinancePayrollStatutoryRule"];
export type PayrollStatutoryRuleInput = components["schemas"]["FinancePayrollStatutoryRuleInput"];
export type PayrollPreset = components["schemas"]["FinancePayrollPreset"];
export type PayrollLedgerStatus = components["schemas"]["FinancePayrollLedgerStatus"];
export type PayrollStaffProfile = components["schemas"]["FinancePayrollStaffProfile"];
export type PayrollStaffProfileDetail = components["schemas"]["FinancePayrollStaffProfileDetail"];
export type PayrollStaffCandidate = components["schemas"]["FinancePayrollStaffCandidate"];
export type PayrollSalaryVersion = NonNullable<
  components["schemas"]["FinancePayrollSalaryVersion"]
>;
export type PayrollSalaryBody = components["schemas"]["FinancePayrollSalaryBody"];
export type PayrollCreateProfileBody =
  components["schemas"]["FinancePayrollCreateStaffProfileBody"];
export type PayrollUpdateProfileBody =
  components["schemas"]["FinancePayrollUpdateStaffProfileBody"];
export type PayrollRun = components["schemas"]["FinancePayrollRun"];
export type PayrollRunDetail = components["schemas"]["FinancePayrollRunDetail"];
export type PayrollLine = components["schemas"]["FinancePayrollLine"];
export type PayrollAdjustment = components["schemas"]["FinancePayrollAdjustment"];
export type PayrollPayItem = components["schemas"]["FinancePayrollPayItem"];
export type PayrollRunStatus = components["schemas"]["FinancePayrollRunStatus"];
export type OwnPayslipSummary = components["schemas"]["FinancePayrollOwnPayslipSummary"];
export type OwnPayslipList = components["schemas"]["FinancePayrollOwnPayslipList"];
export type PayslipSettings = components["schemas"]["FinancePayslipSettings"];
export type PayslipSettingsBody = components["schemas"]["FinancePayslipSettingsBody"];
export type PayslipVisibility = components["schemas"]["FinancePayslipVisibility"];

/** Query keys, all under ["finance", "payroll"] so one invalidation refreshes the module. */
export const payrollKeys = {
  all: ["finance", "payroll"] as const,
  settings: ["finance", "payroll", "settings"] as const,
  payslipSettings: ["finance", "payroll", "payslip-settings"] as const,
  ledger: ["finance", "payroll", "ledger"] as const,
  staff: (includeInactive: boolean) => ["finance", "payroll", "staff", includeInactive] as const,
  candidates: ["finance", "payroll", "candidates"] as const,
  profile: (profileId: string) => ["finance", "payroll", "profile", profileId] as const,
  runs: ["finance", "payroll", "runs"] as const,
  run: (runId: string) => ["finance", "payroll", "run", runId] as const,
  ownPayslips: ["me", "payslips"] as const,
};

export async function fetchPayrollSettings(): Promise<PayrollSettings> {
  const { data } = await api.GET("/api/finance/payroll/settings");
  if (!data) throw new Error("Payroll settings returned no data.");
  return data as PayrollSettings;
}

export async function fetchPayslipSettings(): Promise<PayslipSettings> {
  const { data } = await api.GET("/api/finance/payroll/payslip-settings");
  if (!data) throw new Error("Payslip settings returned no data.");
  return data as PayslipSettings;
}

export async function fetchPayrollLedger(): Promise<PayrollLedgerStatus> {
  const { data } = await api.GET("/api/finance/payroll/ledger");
  if (!data) throw new Error("Payroll ledger status returned no data.");
  return data as PayrollLedgerStatus;
}

export async function fetchStaffProfiles(includeInactive: boolean): Promise<PayrollStaffProfile[]> {
  const { data } = await api.GET("/api/finance/payroll/staff", {
    params: { query: { include_inactive: includeInactive ? "true" : "false" } },
  });
  return (data?.profiles ?? []) as PayrollStaffProfile[];
}

export async function fetchStaffCandidates(): Promise<PayrollStaffCandidate[]> {
  const { data } = await api.GET("/api/finance/payroll/staff/candidates");
  return (data?.candidates ?? []) as PayrollStaffCandidate[];
}

export async function fetchStaffProfile(profileId: string): Promise<PayrollStaffProfileDetail> {
  const { data } = await api.GET("/api/finance/payroll/staff/{profileId}", {
    params: { path: { profileId } },
  });
  if (!data) throw new Error("Payroll profile returned no data.");
  return data as PayrollStaffProfileDetail;
}

export async function fetchPayrollRuns(): Promise<PayrollRun[]> {
  const { data } = await api.GET("/api/finance/payroll/runs", {
    params: { query: { limit: 100, offset: 0 } },
  });
  return (data?.runs ?? []) as PayrollRun[];
}

export async function fetchPayrollRun(runId: string): Promise<PayrollRunDetail> {
  const { data } = await api.GET("/api/finance/payroll/runs/{runId}", {
    params: { path: { runId } },
  });
  if (!data) throw new Error("Payroll run returned no data.");
  return data as PayrollRunDetail;
}

/** The caller's payslips, and when the school shows them (an API without it means "paid"). */
export async function fetchOwnPayslips(): Promise<OwnPayslipList> {
  const { data } = await api.GET("/api/me/payslips");
  return {
    payslips: (data?.payslips ?? []) as OwnPayslipSummary[],
    visibility: data?.visibility ?? "paid",
  };
}

/** A run's payslips as one PDF (every person, or `lineId`'s only), in `locale`. */
export async function fetchRunPayslipsPdf(
  runId: string,
  locale: string,
  lineId?: string,
): Promise<Blob> {
  const { data } = await api.GET("/api/finance/payroll/runs/{runId}/payslips", {
    params: { path: { runId }, query: { line_id: lineId } },
    headers: { "Accept-Language": locale },
    parseAs: "blob",
  });
  if (!data) throw new Error("Payslips unavailable");
  return data as unknown as Blob;
}

/** The signed-in member of staff's own payslip as a PDF. */
export async function fetchOwnPayslipPdf(payslipId: string, locale: string): Promise<Blob> {
  const { data } = await api.GET("/api/me/payslips/{payslipId}/pdf", {
    params: { path: { payslipId } },
    headers: { "Accept-Language": locale },
    parseAs: "blob",
  });
  if (!data) throw new Error("Payslip unavailable");
  return data as unknown as Blob;
}

// ---------------------------------------------------------------------------
// Money in minor units
// ---------------------------------------------------------------------------

/**
 * A typed decimal amount ("1,250.5") to minor units at the currency's exponent, without going
 * through a float. Null when it is not a non-negative amount with at most `minorUnit` decimals.
 */
export function parseMajorToMinor(text: string, minorUnit: number): number | null {
  const cleaned = text.replace(/[,\s]/g, "");
  if (cleaned === "") return null;
  const match = /^(\d+)(?:\.(\d*))?$/.exec(cleaned);
  if (!match) return null;
  const whole = match[1] ?? "0";
  const fraction = match[2] ?? "";
  if (fraction.length > minorUnit) return null;
  const value = Number(whole + fraction.padEnd(minorUnit, "0"));
  return Number.isSafeInteger(value) ? value : null;
}

/** Minor units as the plain decimal a form field shows (125500, 3 → "125.500"). */
export function minorToInput(minor: number, minorUnit: number): string {
  if (minorUnit === 0) return String(minor);
  const negative = minor < 0;
  const digits = String(Math.abs(minor)).padStart(minorUnit + 1, "0");
  const whole = digits.slice(0, digits.length - minorUnit);
  return `${negative ? "-" : ""}${whole}.${digits.slice(digits.length - minorUnit)}`;
}

/** The last day of a "YYYY-MM" month. */
export function monthEnd(period: string): string {
  const [year, month] = period.split("-").map(Number);
  const last = new Date(Date.UTC(year ?? 1970, month ?? 1, 0)).getUTCDate();
  return `${period}-${String(last).padStart(2, "0")}`;
}

/** This month as "YYYY-MM": salaries are usually run near the month's end, for that month. */
export function defaultPayrollPeriod(today = new Date()): string {
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * The Jordan and Saudi presets' English names, as saved before contributions had an Arabic name
 * (000302): an Arabic reader still sees them in Arabic.
 */
const PRESET_NAME_KEYS: Readonly<Record<string, string>> = {
  "Social Security": "payroll.presetNames.jo_ssc",
  "GOSI (Saudi nationals)": "payroll.presetNames.sa_gosi_nationals",
  "GOSI (non-Saudi)": "payroll.presetNames.sa_gosi_non_nationals",
};

/**
 * A pay item's name in the reader's language: its own label (for an Arabic reader, a social
 * security row's Arabic name, or the preset's), else the name for its code.
 */
export function payItemLabel(
  item: PayrollPayItem,
  t: (key: string) => string,
  locale = "en",
): string {
  if (!item.label) return t(`payroll.codes.${item.code}`);
  if (locale !== "ar") return item.label;
  if (item.label_ar) return item.label_ar;
  const key = item.code === "statutory" ? PRESET_NAME_KEYS[item.label] : undefined;
  return key ? t(key) : item.label;
}
