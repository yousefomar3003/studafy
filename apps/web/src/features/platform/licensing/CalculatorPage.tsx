import { ApiError } from "@studafy/api-client";
import { amountsFromShares } from "@studafy/license-pricing";
import { Button, Card, Checkbox, Input, Select, useToast } from "@studafy/ui";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { useFormatters, useTranslation } from "../../../lib/i18n";
import { PaymentSchedule } from "../../license/PaymentSchedule";
import { YearTotals } from "../../license/YearTotals";
import { PlatformPageHeader } from "../PlatformNav";
import { useSchoolDetailQuery, useSchoolsListQuery } from "../queries";

import { AUDIENCES, offersFamilyPlus, shownAudiences } from "./constants";
import { bpsToPercent, currencyMinorUnit, toMinor, useMoney } from "./format";
import { useCreateQuote, useQuoteAction } from "./mutations";
import {
  useCalculationQuery,
  useChangeRequestsQuery,
  useSchoolLicensesQuery,
  useSchoolQuotesQuery,
  useTiersQuery,
} from "./queries";
import { useDebounced } from "./useDebounced";

import "../platform.css";
import "./licensing.css";

import type { QuoteAction } from "./mutations";
import type {
  ChangeRequest,
  ConsoleTier,
  LicenseAudience,
  LicenseCommitment,
  PlatformLicense,
  PriceLine,
  QuoteCalculateBody,
  QuoteCalculation,
  Quote,
} from "./queries";

type QuoteKind = QuoteCalculateBody["kind"];
type PaymentPlan = NonNullable<QuoteCalculateBody["paymentPlan"]>;

const PAYMENT_PLANS: readonly PaymentPlan[] = ["in_full", "monthly", "yearly", "custom"];
const COMMITMENTS: readonly LicenseCommitment[] = ["full_year", "month_to_month"];

interface CustomRow {
  key: number;
  amount: string;
  dueDate: string;
}
type SeatLine = Extract<PriceLine, { kind: "seats" }>;

const KINDS: readonly QuoteKind[] = ["new", "seat_increase", "extension"];
const DEBOUNCE_MS = 300;

interface AudienceState {
  planId: string;
  seats: string;
}

/**
 * The calculator and a school's quotes (`/portal/platform/quotes`). Pick a school and terms; the
 * breakdown is priced live by the API (nothing is saved) -- list price, volume and duration
 * discounts, overlap credits, the adjustment, the price per seat before and after, what the school
 * saves, and how far the next volume bracket is. "Save as quote" stores it as a draft to send.
 *
 * `?schoolId=&licenseId=&kind=` prefill it: the school page's "change seats or tiers" opens a seat
 * increase for a license in force, or a new term re-pricing a draft or awaiting-payment one.
 * `&studentSeats=&studentTier=` prefill the student seats and tier, as a school's "Request AI for
 * students" does from the console inbox.
 *
 * The super admin also picks how the school pays (docs/adr/0021): all at once, monthly over the
 * licence months, yearly, or a custom schedule of amounts and dates; the API previews the
 * instalments and what each licence year carries live.
 *
 * `&requestId=` prices a school's request (000233): its length, start and payment plan prefill the
 * terms (a custom plan's shares become amounts once the total is known), and changing any of them
 * needs a reason the school reads on the quote. Accepting the quote resolves the request.
 */
export default function CalculatorPage() {
  const { t } = useTranslation();
  const { show } = useToast();
  const [params, setParams] = useSearchParams();
  const schoolId = params.get("schoolId");
  const requestId = params.get("requestId");
  const openRequests = useChangeRequestsQuery("open", requestId !== null);
  const request: ChangeRequest | null =
    (requestId && openRequests.data?.find((r) => r.id === requestId && r.schoolId === schoolId)) ||
    null;
  const tiers = useTiersQuery();
  const school = useSchoolDetailQuery(schoolId ?? "", schoolId !== null);
  const licenses = useSchoolLicensesQuery(schoolId);
  const createQuote = useCreateQuote();
  const sendQuote = useQuoteAction();
  // Which save button was pressed, so only that one shows it is working.
  const [saveMode, setSaveMode] = useState<"draft" | "send">("draft");

  const [kind, setKind] = useState<QuoteKind>(
    (KINDS as readonly string[]).includes(params.get("kind") ?? "")
      ? (params.get("kind") as QuoteKind)
      : "new",
  );
  const [licenseId, setLicenseId] = useState(params.get("licenseId") ?? "");
  const [currency, setCurrency] = useState("");
  const [months, setMonths] = useState("12");
  const [startsAt, setStartsAt] = useState("");
  const [familyPlus, setFamilyPlus] = useState(false);
  const [withCredits, setWithCredits] = useState(true);
  const [audiences, setAudiences] = useState<Record<LicenseAudience, AudienceState>>({
    student: {
      planId: params.get("studentTier") ?? "",
      seats: /^\d{1,6}$/.test(params.get("studentSeats") ?? "") ? params.get("studentSeats")! : "",
    },
    teacher: { planId: "", seats: "" },
    parent: { planId: "", seats: "" },
  });
  const [adjustment, setAdjustment] = useState("");
  const [adjustmentReason, setAdjustmentReason] = useState("");
  const [notes, setNotes] = useState("");
  const [plan, setPlan] = useState<PaymentPlan>("in_full");
  // Left unset, the API keeps the licence's commitment (full year for a new licence).
  const [commitment, setCommitment] = useState<LicenseCommitment | "">("");
  const [customRows, setCustomRows] = useState<CustomRow[]>([{ key: 1, amount: "", dueDate: "" }]);
  const [termsReason, setTermsReason] = useState("");

  // The school's request seeds the length, start and plan once.
  const [seededRequest, setSeededRequest] = useState<string | null>(null);
  if (request && seededRequest !== request.id) {
    setSeededRequest(request.id);
    if (request.months !== null) setMonths(String(request.months));
    if (request.startsOn) setStartsAt(request.startsOn);
    if (request.paymentPlan) setPlan(request.paymentPlan);
  }

  const changesLicense = kind !== "new";
  // A change prices a license in force; a new term may instead re-price a draft or awaiting-payment
  // license (accepting the quote then rewrites its terms rather than creating another license).
  const pickable = (licenses.data ?? []).filter((l) =>
    changesLicense
      ? l.status === "active" || l.status === "suspended"
      : l.status === "draft" || l.status === "awaiting_payment",
  );
  const license = pickable.find((l) => l.id === licenseId) ?? null;
  // Only what a license sells today, plus what a picked license in force already holds.
  const held = changesLicense ? license : null;
  const offered = useMemo(
    () => shownAudiences(held).filter((a) => a !== "parent" || familyPlus),
    [held, familyPlus],
  );

  // A picked license seeds the terms: its currency, tiers, seats and Family+ (and, for a new term,
  // its start).
  const [seededLicense, setSeededLicense] = useState<string | null>(null);
  if (license && seededLicense !== license.id) {
    setSeededLicense(license.id);
    setCurrency(license.currencyCode);
    setFamilyPlus(license.includeFamilyPlus);
    if (!changesLicense) setStartsAt(license.startsAt.slice(0, 10));
    setAudiences(
      (prev) =>
        Object.fromEntries(
          AUDIENCES.map((audience) => {
            const row = license.audiences.find((a) => a.audience === audience);
            // A seat increase asks for new totals: keep totals the inbox prefilled when they are more.
            const wanted = Number(prev[audience].seats || "0");
            const seats = Math.max(row?.purchased ?? 0, changesLicense ? wanted : 0);
            return [
              audience,
              { planId: row?.tier?.id ?? prev[audience].planId, seats: String(seats) },
            ];
          }),
        ) as Record<LicenseAudience, AudienceState>,
    );
  }

  const activeTiers = (tiers.data ?? []).filter((tier) => tier.isActive);
  const currencies = [
    ...new Set(
      activeTiers.flatMap((tier) =>
        tier.prices.filter((p) => p.isActive).map((p) => p.currencyCode),
      ),
    ),
  ].sort();
  const effectiveCurrency =
    currency || (license?.currencyCode ?? school.data?.currencyCode ?? currencies[0] ?? "");

  const adjustmentMinor =
    adjustment.trim() === "" ? 0 : signedMinor(adjustment, currencyMinorUnit(effectiveCurrency));
  // A custom schedule goes to the API only once every row is a positive amount with a date; the
  // calculation then reports anything else wrong with it (the sum, the order, a past date).
  const customSchedule = useMemo(() => {
    const minorUnit = currencyMinorUnit(effectiveCurrency);
    const parsed = customRows.map((row) => ({
      amountMinor: toMinor(row.amount, minorUnit),
      dueDate: row.dueDate,
    }));
    return parsed.every((row) => row.amountMinor !== null && row.amountMinor > 0 && row.dueDate)
      ? parsed.map((row) => ({ amountMinor: row.amountMinor!, dueDate: row.dueDate }))
      : null;
  }, [customRows, effectiveCurrency]);
  const body = useMemo<QuoteCalculateBody | null>(() => {
    if (changesLicense && !license) return null;
    if (!effectiveCurrency) return null;
    if (adjustmentMinor === null) return null;
    const monthsNumber = Number(months);
    if (kind !== "seat_increase" && (!Number.isInteger(monthsNumber) || monthsNumber < 1))
      return null;
    const audienceInput = (audience: LicenseAudience) => {
      const row = audiences[audience];
      if (!offered.includes(audience)) return undefined;
      const seats = Number(row.seats || "0");
      if (!Number.isInteger(seats) || seats < 0) return undefined;
      return seats > 0 || row.planId ? { planId: row.planId || null, seats } : undefined;
    };
    return {
      schoolId: schoolId ?? undefined,
      kind,
      licenseId: license?.id,
      currencyCode: effectiveCurrency,
      months: kind === "seat_increase" ? undefined : monthsNumber,
      startsAt:
        kind === "new" && startsAt ? new Date(`${startsAt}T00:00:00Z`).toISOString() : undefined,
      includeFamilyPlus: familyPlus && offersFamilyPlus(held),
      student: audienceInput("student"),
      teacher: audienceInput("teacher"),
      parent: audienceInput("parent"),
      includeOverlapCredits: withCredits,
      adjustment:
        adjustmentMinor !== 0
          ? { amountMinor: adjustmentMinor, reason: adjustmentReason.trim() }
          : null,
      paymentPlan: plan,
      paymentSchedule: plan === "custom" ? customSchedule : null,
      changeRequestId: request?.id ?? null,
    };
  }, [
    request,
    adjustmentMinor,
    adjustmentReason,
    audiences,
    changesLicense,
    customSchedule,
    plan,
    effectiveCurrency,
    familyPlus,
    kind,
    held,
    license,
    months,
    offered,
    schoolId,
    startsAt,
    withCredits,
  ]);
  const settledBody = useDebounced(body, DEBOUNCE_MS);
  const calculation = useCalculationQuery(settledBody);
  // A custom proposal is shares of a total the school did not have: once priced, they become amounts.
  const [seededShares, setSeededShares] = useState<string | null>(null);
  const pricedTotal = calculation.data?.breakdown.totalMinor;
  if (
    request?.paymentProposal &&
    plan === "custom" &&
    pricedTotal !== undefined &&
    seededShares !== request.id
  ) {
    setSeededShares(request.id);
    const minorUnit = currencyMinorUnit(effectiveCurrency);
    setCustomRows(
      amountsFromShares(pricedTotal, request.paymentProposal).map((instalment, index) => ({
        key: index + 1,
        amount: (instalment.amountMinor / 10 ** minorUnit).toFixed(minorUnit),
        dueDate: instalment.dueDate,
      })),
    );
  }
  const termsChanges = calculation.data?.termsChanges ?? [];
  const termsReasonMissing = termsChanges.length > 0 && termsReason.trim() === "";
  const reasonMissing =
    adjustmentMinor !== 0 && adjustmentMinor !== null && adjustmentReason.trim() === "";
  const scheduleInvalid =
    plan === "custom" &&
    (customSchedule === null || (calculation.data?.scheduleErrors.length ?? 0) > 0);

  // Why the quote can't be saved yet, in the order the form is filled in; null once it can be.
  const saveBlocked: string | null = !schoolId
    ? t("platformLicensing.calculator.pickSchoolFirst")
    : !body
      ? t("platformLicensing.calculator.blocked.terms")
      : reasonMissing
        ? t("platformLicensing.calculator.blocked.adjustmentReason")
        : plan === "custom" && customSchedule === null
          ? t("platformLicensing.calculator.blocked.schedule")
          : calculation.isError
            ? t("platformLicensing.calculator.blocked.price")
            : !calculation.data
              ? null
              : scheduleInvalid
                ? t("platformLicensing.calculator.blocked.schedule")
                : termsReasonMissing
                  ? t("platformLicensing.calculator.blocked.termsReason")
                  : null;
  const canSave = !saveBlocked && Boolean(calculation.data);

  function save(andSend: boolean) {
    if (!schoolId || !body || reasonMissing || scheduleInvalid || termsReasonMissing) return;
    const { changeRequestId, ...terms } = body;
    const failed = (title: string) => (error: unknown) =>
      show({
        variant: "error",
        title,
        description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
      });
    createQuote.mutate(
      {
        schoolId,
        body: {
          ...terms,
          changeRequestId,
          termsChangeReason: termsChanges.length > 0 ? termsReason.trim() : null,
          commitment: commitment || undefined,
          notes: notes.trim() || null,
        },
      },
      {
        onSuccess: (quote) => {
          if (!andSend) {
            show({ variant: "success", title: t("platformLicensing.calculator.saved") });
            return;
          }
          sendQuote.mutate(
            { schoolId, quoteId: quote.id, action: "send" },
            {
              onSuccess: () =>
                show({ variant: "success", title: t("platformLicensing.calculator.sent") }),
              // The draft is kept: it can still be sent from the quotes list below.
              onError: failed(t("platformLicensing.calculator.sendError")),
            },
          );
        },
        onError: failed(t("platformLicensing.calculator.saveError")),
      },
    );
  }

  const setAudience = (audience: LicenseAudience, patch: Partial<AudienceState>) =>
    setAudiences((prev) => ({ ...prev, [audience]: { ...prev[audience], ...patch } }));

  return (
    <>
      <PlatformPageHeader
        title={t("platformLicensing.calculator.title")}
        description={t("platformLicensing.calculator.description")}
      />

      <SchoolPicker
        schoolId={schoolId}
        schoolName={school.data?.name ?? null}
        onPick={(id) => setParams(id ? { schoolId: id } : {})}
      />

      {request ? <SchoolRequestCard request={request} /> : null}

      <div className="licensing-calculator">
        <Card as="section" aria-labelledby="calculator-terms">
          <Card.Header>
            <h2 id="calculator-terms">{t("platformLicensing.calculator.termsTitle")}</h2>
          </Card.Header>
          <Card.Body>
            <div className="licensing-form-grid">
              <Select
                label={t("platformLicensing.calculator.kindLabel")}
                value={kind}
                onChange={setKind}
                options={KINDS.map((value) => ({
                  value,
                  label: t(`platformLicensing.quoteKind.${value}`),
                }))}
              />
              {changesLicense ? (
                <Select
                  label={t("platformLicensing.calculator.licenseLabel")}
                  value={license?.id ?? ""}
                  onChange={setLicenseId}
                  placeholder={t("platformLicensing.calculator.licensePlaceholder")}
                  options={pickable.map((l) => ({ value: l.id, label: licenseLabel(l, t) }))}
                />
              ) : pickable.length > 0 ? (
                <Select
                  label={t("platformLicensing.calculator.licenseLabel")}
                  value={license?.id ?? ""}
                  onChange={setLicenseId}
                  options={[
                    { value: "", label: t("platformLicensing.calculator.newLicenseOption") },
                    ...pickable.map((l) => ({ value: l.id, label: licenseLabel(l, t) })),
                  ]}
                />
              ) : null}
              <Select
                label={t("platformLicensing.calculator.currencyLabel")}
                value={effectiveCurrency}
                onChange={setCurrency}
                disabled={license !== null}
                options={[
                  ...currencies.map((code) => ({ value: code, label: code })),
                  // The school's or licence's currency still shows when no tier is priced in it.
                  ...(effectiveCurrency && !currencies.includes(effectiveCurrency)
                    ? [
                        {
                          value: effectiveCurrency,
                          label: t("platformLicensing.calculator.currencyUnpriced", {
                            code: effectiveCurrency,
                          }),
                        },
                      ]
                    : []),
                ]}
              />
              {kind === "seat_increase" ? null : (
                <Input
                  label={
                    kind === "extension"
                      ? t("platformLicensing.calculator.extendMonthsLabel")
                      : t("platformLicensing.calculator.monthsLabel")
                  }
                  type="number"
                  min={1}
                  max={120}
                  value={months}
                  onChange={(event) => setMonths(event.target.value)}
                />
              )}
              {kind === "new" ? (
                <Input
                  label={t("platformLicensing.calculator.startsLabel")}
                  type="date"
                  value={startsAt}
                  onChange={(event) => setStartsAt(event.target.value)}
                />
              ) : null}
            </div>

            {offersFamilyPlus(held) ? (
              <Checkbox
                label={t("platformLicensing.calculator.familyPlusLabel")}
                checked={familyPlus}
                onChange={(event) => setFamilyPlus(event.target.checked)}
              />
            ) : null}

            <h3>{t("platformLicensing.calculator.seatsHeading")}</h3>
            {offered.map((audience) => (
              <AudienceRow
                key={audience}
                audience={audience}
                tiers={activeTiers.filter((tier) => tier.audience === audience)}
                value={audiences[audience]}
                tierLocked={
                  kind !== "new" &&
                  Boolean(license?.audiences.find((a) => a.audience === audience)?.tier)
                }
                seatsLocked={kind === "extension"}
                onChange={(patch) => setAudience(audience, patch)}
              />
            ))}
            {kind === "seat_increase" ? (
              <p className="platform-muted">{t("platformLicensing.calculator.seatIncreaseHelp")}</p>
            ) : null}

            <h3>{t("platformLicensing.calculator.adjustmentHeading")}</h3>
            <div className="licensing-form-grid">
              <Input
                label={t("platformLicensing.calculator.adjustmentLabel", {
                  currency: effectiveCurrency,
                })}
                helperText={t("platformLicensing.calculator.adjustmentHelp")}
                value={adjustment}
                inputMode="decimal"
                error={
                  adjustmentMinor === null
                    ? t("platformLicensing.calculator.amountError")
                    : undefined
                }
                onChange={(event) => setAdjustment(event.target.value)}
              />
              <Input
                label={t("platformLicensing.calculator.reasonLabel")}
                value={adjustmentReason}
                error={reasonMissing ? t("platformLicensing.calculator.reasonRequired") : undefined}
                onChange={(event) => setAdjustmentReason(event.target.value)}
              />
            </div>
            <Checkbox
              label={t("platformLicensing.calculator.creditsLabel")}
              checked={withCredits}
              onChange={(event) => setWithCredits(event.target.checked)}
            />

            <h3>{t("platformLicensing.calculator.planHeading")}</h3>
            <Select
              label={t("platformLicensing.calculator.planLabel")}
              value={plan}
              onChange={setPlan}
              options={PAYMENT_PLANS.map((value) => ({
                value,
                label: t(`platformLicensing.calculator.plan.${value}`),
              }))}
            />
            {kind === "seat_increase" ? null : (
              <Select
                label={t("platformLicensing.calculator.commitmentLabel")}
                helperText={t("platformLicensing.calculator.commitmentHelp")}
                value={commitment}
                onChange={setCommitment}
                options={[
                  {
                    value: "" as const,
                    label: t("platformLicensing.calculator.commitmentDefault"),
                  },
                  ...COMMITMENTS.map((value) => ({
                    value,
                    label: t(`platformLicensing.commitment.${value}`),
                  })),
                ]}
              />
            )}
            {plan === "custom" ? (
              <CustomScheduleEditor
                rows={customRows}
                currency={effectiveCurrency}
                totalMinor={calculation.data?.breakdown.totalMinor ?? null}
                onChange={setCustomRows}
              />
            ) : null}
            {request ? (
              <div className="platform-stack" data-testid="terms-change">
                {termsChanges.length > 0 ? (
                  <p role="status" className="licensing-errors">
                    {t("platformLicensing.calculator.termsChanged", {
                      changes: termsChanges
                        .map((change) => t(`schoolLicense.quote.terms.change.${change}`))
                        .join(", "),
                    })}
                  </p>
                ) : (
                  <p className="platform-muted">{t("platformLicensing.calculator.termsKept")}</p>
                )}
                <Input
                  label={t("platformLicensing.calculator.termsReasonLabel")}
                  helperText={t("platformLicensing.calculator.termsReasonHelp")}
                  value={termsReason}
                  maxLength={1000}
                  error={
                    termsReasonMissing
                      ? t("platformLicensing.calculator.termsReasonRequired")
                      : undefined
                  }
                  onChange={(event) => setTermsReason(event.target.value)}
                />
              </div>
            ) : null}
          </Card.Body>
        </Card>

        <div className="platform-stack">
          <Breakdown
            calculation={calculation.data ?? null}
            pending={calculation.isFetching}
            error={
              calculation.error instanceof ApiError
                ? (calculation.error.detail ?? calculation.error.title)
                : calculation.isError
                  ? t("platformLicensing.calculator.priceError")
                  : null
            }
          />
          {calculation.data ? <NextBrackets calculation={calculation.data} /> : null}
          {calculation.data ? (
            <SchedulePreview
              calculation={calculation.data}
              customIncomplete={plan === "custom" && customSchedule === null}
            />
          ) : null}
          <Card as="section" aria-labelledby="calculator-save">
            <Card.Header>
              <h2 id="calculator-save">{t("platformLicensing.calculator.saveTitle")}</h2>
            </Card.Header>
            <Card.Body>
              <Input
                label={t("platformLicensing.calculator.notesLabel")}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            </Card.Body>
            <Card.Footer>
              <Button
                variant="primary"
                disabled={!canSave || sendQuote.isPending}
                loading={saveMode === "send" && (createQuote.isPending || sendQuote.isPending)}
                onClick={() => {
                  setSaveMode("send");
                  save(true);
                }}
              >
                {t("platformLicensing.calculator.saveAndSend")}
              </Button>
              <Button
                variant="secondary"
                disabled={!canSave || sendQuote.isPending}
                loading={saveMode === "draft" && createQuote.isPending}
                onClick={() => {
                  setSaveMode("draft");
                  save(false);
                }}
              >
                {t("platformLicensing.calculator.save")}
              </Button>
              {saveBlocked ? (
                <span className="platform-muted" role="status">
                  {saveBlocked}
                </span>
              ) : null}
            </Card.Footer>
          </Card>
        </div>
      </div>

      {schoolId ? <SchoolQuotes schoolId={schoolId} /> : null}
    </>
  );
}

/** What the school asked for: the calculator starts from it, and departing from it needs a reason. */
function SchoolRequestCard({ request }: { request: ChangeRequest }) {
  const { t } = useTranslation();
  const { formatDate, formatNumber } = useFormatters();
  const date = (iso: string) => formatDate(new Date(`${iso}T00:00:00Z`), { dateStyle: "medium" });
  return (
    <Card as="section" aria-labelledby="calculator-request" data-testid="school-request">
      <Card.Header>
        <h2 id="calculator-request">{t("platformLicensing.calculator.request.title")}</h2>
      </Card.Header>
      <Card.Body>
        <dl className="licensing-request">
          <div>
            <dt>{t("platformLicensing.calculator.request.length")}</dt>
            <dd>
              {request.months !== null
                ? t("platformLicensing.inbox.wants.months", { count: request.months })
                : t("platformLicensing.calculator.request.open")}
            </dd>
          </div>
          {request.startsOn ? (
            <div>
              <dt>{t("platformLicensing.calculator.request.start")}</dt>
              <dd>{date(request.startsOn)}</dd>
            </div>
          ) : null}
          <div>
            <dt>{t("platformLicensing.calculator.request.plan")}</dt>
            <dd>
              {request.paymentPlan
                ? t(`platformLicensing.calculator.plan.${request.paymentPlan}`)
                : t("platformLicensing.calculator.request.open")}
            </dd>
          </div>
        </dl>
        {request.paymentProposal ? (
          <ol className="licensing-proposal">
            {request.paymentProposal.map((instalment, index) => (
              <li key={index}>
                {t("platformLicensing.calculator.request.proposalRow", {
                  date: date(instalment.dueDate),
                  percent: formatNumber(instalment.shareBps / 100, { maximumFractionDigits: 2 }),
                })}
              </li>
            ))}
          </ol>
        ) : null}
        <p className="platform-muted">“{request.note}”</p>
      </Card.Body>
    </Card>
  );
}

/**
 * The custom schedule: one row per instalment (amount and due date), added and removed freely, with
 * what is still left to schedule against the quote's total.
 */
function CustomScheduleEditor({
  rows,
  currency,
  totalMinor,
  onChange,
}: {
  rows: CustomRow[];
  currency: string;
  totalMinor: number | null;
  onChange: (rows: CustomRow[]) => void;
}) {
  const { t } = useTranslation();
  const money = useMoney();
  const minorUnit = currencyMinorUnit(currency);
  const scheduled = rows.reduce((sum, row) => sum + (toMinor(row.amount, minorUnit) ?? 0), 0);
  const update = (key: number, patch: Partial<CustomRow>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  return (
    <fieldset className="licensing-schedule-editor">
      <legend>{t("platformLicensing.calculator.customHeading")}</legend>
      {rows.map((row, index) => (
        <div key={row.key} className="licensing-form-grid">
          <Input
            label={t("platformLicensing.calculator.customAmountLabel", {
              position: index + 1,
              currency,
            })}
            inputMode="decimal"
            value={row.amount}
            error={
              row.amount.trim() !== "" && !(toMinor(row.amount, minorUnit)! > 0)
                ? t("platformLicensing.calculator.amountError")
                : undefined
            }
            onChange={(event) => update(row.key, { amount: event.target.value })}
          />
          <Input
            label={t("platformLicensing.calculator.customDueLabel", { position: index + 1 })}
            type="date"
            value={row.dueDate}
            onChange={(event) => update(row.key, { dueDate: event.target.value })}
          />
          {rows.length > 1 ? (
            <Button
              type="button"
              variant="tertiary"
              onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
            >
              {t("platformLicensing.calculator.customRemove", { position: index + 1 })}
            </Button>
          ) : null}
        </div>
      ))}
      <div className="platform-actions">
        <Button
          type="button"
          variant="secondary"
          disabled={rows.length >= 24}
          onClick={() =>
            onChange([
              ...rows,
              { key: Math.max(...rows.map((r) => r.key)) + 1, amount: "", dueDate: "" },
            ])
          }
        >
          {t("platformLicensing.calculator.customAdd")}
        </Button>
        {totalMinor !== null ? (
          <span className="platform-muted" role="status">
            {t("platformLicensing.calculator.customLeft", {
              amount: money(totalMinor - scheduled, currency),
            })}
          </span>
        ) : null}
      </div>
    </fieldset>
  );
}

/** The instalments the quote would be invoiced in if accepted today, or what is wrong with them. */
function SchedulePreview({
  calculation,
  customIncomplete,
}: {
  calculation: QuoteCalculation;
  customIncomplete: boolean;
}) {
  const { t } = useTranslation();
  const title = t("schoolLicense.schedule.title");
  const errors = customIncomplete ? ["incomplete"] : calculation.scheduleErrors;
  return (
    <Card as="section" aria-labelledby="calculator-schedule">
      <Card.Header>
        <h2 id="calculator-schedule">{title}</h2>
      </Card.Header>
      <Card.Body>
        {errors.length > 0 ? (
          <ul role="alert" className="licensing-errors">
            {errors.map((error) => (
              <li key={error}>{t(`platformLicensing.calculator.scheduleErrors.${error}`)}</li>
            ))}
          </ul>
        ) : (
          <>
            <p className="platform-muted">
              {t(`schoolLicense.schedule.plan.${calculation.paymentPlan}`, {
                count: calculation.schedulePreview.length,
              })}
            </p>
            <h3>{t("schoolLicense.years.title")}</h3>
            <YearTotals rows={calculation.yearTotals} currencyCode={calculation.currencyCode} />
            <h3>{t("schoolLicense.schedule.listTitle")}</h3>
            <PaymentSchedule
              rows={calculation.schedulePreview}
              currencyCode={calculation.currencyCode}
              caption={title}
            />
            <p className="platform-muted">{t("schoolLicense.schedule.previewNote")}</p>
          </>
        )}
      </Card.Body>
    </Card>
  );
}

/** "12.50" or "-12.50" -> signed minor units; null when not an amount. */
function signedMinor(value: string, minorUnit: number): number | null {
  const trimmed = value.trim();
  const negative = trimmed.startsWith("-");
  const amount = toMinor(negative ? trimmed.slice(1) : trimmed, minorUnit);
  if (amount === null) return null;
  return negative ? -amount : amount;
}

function licenseLabel(license: PlatformLicense, t: ReturnType<typeof useTranslation>["t"]): string {
  return t("platformLicensing.calculator.licenseOption", {
    status: t(`platformLicensing.licenseStatus.${license.status}`),
    from: license.startsAt.slice(0, 10),
    to: license.endsAt.slice(0, 10),
  });
}

function SchoolPicker({
  schoolId,
  schoolName,
  onPick,
}: {
  schoolId: string | null;
  schoolName: string | null;
  onPick: (schoolId: string | null) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const settled = useDebounced(search.trim(), DEBOUNCE_MS);
  const results = useSchoolsListQuery({ search: settled, status: "", page: 0 });

  if (schoolId) {
    return (
      <div className="platform-toolbar licensing-row">
        <p>
          {t("platformLicensing.calculator.schoolSelected")}{" "}
          <Link to={`/portal/platform/schools/${schoolId}`}>{schoolName ?? schoolId}</Link>
        </p>
        <Button variant="tertiary" onClick={() => onPick(null)}>
          {t("platformLicensing.calculator.changeSchool")}
        </Button>
      </div>
    );
  }
  return (
    <div className="platform-toolbar sf-field-row">
      <Input
        label={t("platformLicensing.calculator.schoolSearch")}
        helperText={t("platformLicensing.calculator.schoolSearchHelp")}
        type="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {settled !== "" ? (
        <ul
          className="platform-breakdown"
          aria-label={t("platformLicensing.calculator.schoolResults")}
        >
          {(results.data?.schools ?? []).map((school) => (
            <li key={school.id}>
              <span>{school.name}</span>
              <Button variant="tertiary" onClick={() => onPick(school.id)}>
                {t("platformLicensing.calculator.pickSchool")}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function AudienceRow({
  audience,
  tiers,
  value,
  tierLocked,
  seatsLocked,
  onChange,
}: {
  audience: LicenseAudience;
  tiers: ConsoleTier[];
  value: AudienceState;
  tierLocked: boolean;
  seatsLocked: boolean;
  onChange: (patch: Partial<AudienceState>) => void;
}) {
  const { t } = useTranslation();
  const audienceName = t(`platformLicensing.audience.${audience}`);
  return (
    <div className="licensing-audience">
      <span className="licensing-audience__name">{audienceName}</span>
      <Select
        label={t("platformLicensing.calculator.tierLabel", { audience: audienceName })}
        value={value.planId}
        onChange={(planId) => onChange({ planId })}
        disabled={tierLocked}
        placeholder={t("platformLicensing.calculator.tierPlaceholder")}
        options={tiers.map((tier) => ({ value: tier.id, label: tier.displayName }))}
      />
      <Input
        label={t("platformLicensing.calculator.seatsLabel", { audience: audienceName })}
        type="number"
        min={0}
        value={value.seats}
        disabled={seatsLocked}
        onChange={(event) => onChange({ seats: event.target.value })}
      />
    </div>
  );
}

function Breakdown({
  calculation,
  pending,
  error,
}: {
  calculation: QuoteCalculation | null;
  pending: boolean;
  error: string | null;
}) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const money = useMoney();
  const currency = calculation?.breakdown.currencyCode ?? "";
  const m = (amount: number) => money(amount, currency);

  return (
    <Card as="section" aria-labelledby="calculator-breakdown" aria-busy={pending}>
      <Card.Header>
        <h2 id="calculator-breakdown">{t("platformLicensing.calculator.breakdownTitle")}</h2>
      </Card.Header>
      <Card.Body>
        {error ? <p role="alert">{error}</p> : null}
        {!calculation && !error ? (
          <p className="platform-muted">{t("platformLicensing.calculator.breakdownEmpty")}</p>
        ) : null}
        {calculation ? (
          <>
            <p className="platform-muted">
              {calculation.prorateDays
                ? t("platformLicensing.calculator.period.days", { days: calculation.prorateDays })
                : t("platformLicensing.calculator.period.months", { months: calculation.months })}
            </p>
            <div className="platform-table-scroll">
              <table className="platform-table">
                <caption className="sf-visually-hidden">
                  {t("platformLicensing.calculator.breakdownTitle")}
                </caption>
                <tbody>
                  {calculation.breakdown.lines.map((line, index) =>
                    line.kind === "seats" ? (
                      <SeatRows key={index} line={line} currency={currency} />
                    ) : line.kind === "overlap_credit" ? (
                      <tr key={index}>
                        <th scope="row">{line.description}</th>
                        <td className="licensing-amount licensing-negative">
                          {m(line.amountMinor)}
                        </td>
                      </tr>
                    ) : (
                      <tr key={index}>
                        <th scope="row">
                          {t("platformLicensing.calculator.adjustmentLine", {
                            reason: line.reason,
                          })}
                        </th>
                        <td className="licensing-amount">{m(line.amountMinor)}</td>
                      </tr>
                    ),
                  )}
                  <tr>
                    <th scope="row">{t("platformLicensing.calculator.listTotal")}</th>
                    <td className="licensing-amount">{m(calculation.breakdown.listTotalMinor)}</td>
                  </tr>
                  {calculation.breakdown.creditTotalMinor > 0 ? (
                    <tr>
                      <th scope="row">{t("platformLicensing.calculator.creditTotal")}</th>
                      <td className="licensing-amount licensing-negative">
                        {m(-calculation.breakdown.creditTotalMinor)}
                      </td>
                    </tr>
                  ) : null}
                  <tr>
                    <th scope="row">{t("platformLicensing.calculator.total")}</th>
                    <td className="licensing-amount licensing-total">
                      {m(calculation.breakdown.totalMinor)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            {calculation.breakdown.savingsMinor > 0 ? (
              <p className="licensing-savings">
                {t("platformLicensing.calculator.youSave", {
                  amount: m(calculation.breakdown.savingsMinor),
                  percent: bpsToPercent(calculation.breakdown.savingsBps),
                })}
              </p>
            ) : null}
            <p className="platform-muted">
              {t("platformLicensing.calculator.seatsTotal", {
                seats: formatNumber(
                  calculation.breakdown.lines
                    .filter((l): l is SeatLine => l.kind === "seats")
                    .reduce((n, l) => n + l.seats, 0),
                ),
              })}
            </p>
          </>
        ) : null}
      </Card.Body>
    </Card>
  );
}

function SeatRows({ line, currency }: { line: SeatLine; currency: string }) {
  const { t } = useTranslation();
  const money = useMoney();
  const m = (amount: number) => money(amount, currency);
  const audience = t(`platformLicensing.audience.${line.audience}`);
  return (
    <>
      <tr>
        <th scope="row">
          {t("platformLicensing.calculator.seatLine", {
            tier: line.tierName,
            seats: line.seats,
            audience,
          })}
          <div className="platform-muted">
            {t("platformLicensing.calculator.perSeat", {
              before: m(line.listPricePerSeatMonthMinor),
              after: m(line.pricePerSeatMonthMinor),
            })}
          </div>
        </th>
        <td className="licensing-amount">{m(line.listAmountMinor)}</td>
      </tr>
      {line.volumeDiscountMinor > 0 ? (
        <tr>
          <th scope="row">
            {t("platformLicensing.calculator.volumeDiscount", {
              percent: bpsToPercent(line.volumeDiscountBps),
            })}
          </th>
          <td className="licensing-amount licensing-negative">{m(-line.volumeDiscountMinor)}</td>
        </tr>
      ) : null}
      {line.durationDiscountMinor > 0 ? (
        <tr>
          <th scope="row">
            {t("platformLicensing.calculator.durationDiscount", {
              percent: bpsToPercent(line.durationDiscountBps),
            })}
          </th>
          <td className="licensing-amount licensing-negative">{m(-line.durationDiscountMinor)}</td>
        </tr>
      ) : null}
    </>
  );
}

/** "Add 20 seats to reach 10% off": how the price per seat drops at each audience's next bracket. */
function NextBrackets({ calculation }: { calculation: QuoteCalculation }) {
  const { t } = useTranslation();
  const money = useMoney();
  const currency = calculation.breakdown.currencyCode;
  const lines = calculation.breakdown.lines.filter(
    (line): line is SeatLine => line.kind === "seats" && line.nextVolumeBracket !== null,
  );
  if (lines.length === 0) return null;
  return (
    <Card as="section" aria-labelledby="calculator-next">
      <Card.Header>
        <h2 id="calculator-next">{t("platformLicensing.calculator.nextTitle")}</h2>
      </Card.Header>
      <Card.Body>
        <div className="platform-table-scroll">
          <table className="platform-table">
            <caption className="sf-visually-hidden">
              {t("platformLicensing.calculator.nextTitle")}
            </caption>
            <thead>
              <tr>
                <th scope="col">{t("platformLicensing.calculator.nextColumns.audience")}</th>
                <th scope="col">{t("platformLicensing.calculator.nextColumns.offer")}</th>
                <th scope="col">{t("platformLicensing.calculator.nextColumns.now")}</th>
                <th scope="col">{t("platformLicensing.calculator.nextColumns.then")}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.audience}>
                  <td>{t(`platformLicensing.audience.${line.audience}`)}</td>
                  <td>
                    {t("platformLicensing.calculator.nextOffer", {
                      count: line.nextVolumeBracket!.seatsToAdd,
                      percent: bpsToPercent(line.nextVolumeBracket!.discountBps),
                    })}
                  </td>
                  <td className="licensing-amount">
                    {money(line.pricePerSeatMonthMinor, currency)}
                  </td>
                  <td className="licensing-amount">
                    {money(line.nextVolumeBracket!.pricePerSeatMonthMinor, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card.Body>
    </Card>
  );
}

const QUOTE_ACTIONS: Record<Quote["status"], readonly QuoteAction[]> = {
  draft: ["send", "accept", "withdraw"],
  sent: ["accept", "withdraw"],
  accepted: [],
  expired: [],
  withdrawn: [],
  declined: [],
};

/** The school's quotes with their statuses and the moves each allows. */
export function SchoolQuotes({ schoolId }: { schoolId: string }) {
  const { t } = useTranslation();
  const { show } = useToast();
  const { formatDate } = useFormatters();
  const money = useMoney();
  const quotes = useSchoolQuotesQuery(schoolId);
  const action = useQuoteAction();

  function run(quote: Quote, move: QuoteAction) {
    action.mutate(
      { schoolId, quoteId: quote.id, action: move },
      {
        onSuccess: () =>
          show({ variant: "success", title: t(`platformLicensing.quotes.done.${move}`) }),
        onError: (error) =>
          show({
            variant: "error",
            title: t("platformLicensing.common.saveError"),
            description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
          }),
      },
    );
  }

  return (
    <Card as="section" aria-labelledby={`quotes-${schoolId}`}>
      <Card.Header>
        <h2 id={`quotes-${schoolId}`}>{t("platformLicensing.quotes.title")}</h2>
      </Card.Header>
      <Card.Body>
        {quotes.isPending ? <p role="status">{t("site.common.loading")}</p> : null}
        {quotes.data && quotes.data.length === 0 ? (
          <p className="platform-muted">{t("platformLicensing.quotes.empty")}</p>
        ) : null}
        {quotes.data && quotes.data.length > 0 ? (
          <div className="platform-table-scroll">
            <table className="platform-table">
              <caption className="sf-visually-hidden">
                {t("platformLicensing.quotes.title")}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{t("platformLicensing.quotes.columns.created")}</th>
                  <th scope="col">{t("platformLicensing.quotes.columns.kind")}</th>
                  <th scope="col">{t("platformLicensing.quotes.columns.terms")}</th>
                  <th scope="col">{t("platformLicensing.quotes.columns.total")}</th>
                  <th scope="col">{t("platformLicensing.quotes.columns.validUntil")}</th>
                  <th scope="col">{t("platformLicensing.quotes.columns.status")}</th>
                  <th scope="col">
                    <span className="sf-visually-hidden">
                      {t("platformLicensing.common.actions")}
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {quotes.data.map((quote) => (
                  <tr key={quote.id}>
                    <td>{formatDate(new Date(quote.createdAt), { dateStyle: "medium" })}</td>
                    <td>{t(`platformLicensing.quoteKind.${quote.kind}`)}</td>
                    <td>
                      <div className="platform-cell-stack">
                        <span>
                          {t("platformLicensing.quotes.termsValue", {
                            months: quote.months,
                            plan: t(`platformLicensing.calculator.plan.${quote.paymentPlan}`),
                          })}
                        </span>
                        <span className="platform-muted" data-testid="quote-commitment">
                          {t(`platformLicensing.commitment.${quote.commitment}`)}
                        </span>
                        {quote.changeRequestId ? (
                          <span className="platform-muted" data-testid="quote-terms-source">
                            {quote.termsChanges.length > 0
                              ? t("platformLicensing.quotes.changedFromRequest", {
                                  reason: quote.termsChangeReason ?? "",
                                })
                              : t("platformLicensing.quotes.asRequested")}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="licensing-amount">
                      {money(quote.totalMinor, quote.currencyCode, quote.minorUnit)}
                    </td>
                    <td>{formatDate(new Date(quote.validUntil), { dateStyle: "medium" })}</td>
                    <td>
                      <div className="platform-cell-stack">
                        <span className="platform-pill" data-status={quote.status}>
                          {t(`platformLicensing.quoteStatus.${quote.status}`)}
                        </span>
                        {quote.status === "declined" ? (
                          <span className="platform-muted" data-testid="quote-decline-reason">
                            {quote.declineReason
                              ? t("platformLicensing.quotes.declineReason", {
                                  reason: quote.declineReason,
                                })
                              : t("platformLicensing.quotes.declinedNoReason")}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td>
                      <div className="platform-actions">
                        {QUOTE_ACTIONS[quote.status].map((move) => (
                          <Button
                            key={move}
                            variant={move === "send" ? "secondary" : "tertiary"}
                            disabled={action.isPending}
                            onClick={() => run(quote, move)}
                          >
                            {t(`platformLicensing.quotes.actions.${move}`)}
                          </Button>
                        ))}
                        {quote.invoiceId ? (
                          <Link to={`/portal/platform/payments/${schoolId}/${quote.invoiceId}`}>
                            {t("platformLicensing.quotes.openInvoice")}
                          </Link>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card.Body>
    </Card>
  );
}
