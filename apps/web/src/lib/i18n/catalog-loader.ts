/**
 * On-demand translation catalogs. Only the English shell (`en.json` + `en/site.json`: headers, sign-in,
 * marketing, shared components) ships in the entry bundle — that is what every public page needs,
 * and keeping the rest out of the critical path is what holds the Lighthouse budgets
 * (`lighthouserc.json`). Everything else is fetched as a separate chunk:
 *
 * - the shell for a non-English locale, before the first render (`main.tsx`) or a language switch;
 * - each feature area (`finance`, `principal`, …), alongside the lazy route that needs it
 *   (`lazyWithCatalogs` in `app/routes.tsx`), for the active language only.
 *
 * A language switch first loads the new language's shell plus every area already requested this
 * session, then calls `changeLanguage`, so the UI never renders raw keys mid-switch. Bundles are
 * deep-merged into the single `translation` namespace, so keys stay `t("finance.…")`.
 */
import { isSupportedLocale, type Locale } from "./config";
import { i18next } from "./i18next";

export type CatalogArea =
  | "adminPeople"
  | "adminSchool"
  | "finance"
  | "financeReports"
  | "payroll"
  | "financeBanking"
  | "principal"
  | "attendanceOffice"
  | "platform"
  | "platformLicensing"
  | "schoolLicense"
  | "onboarding"
  | "academicGrading"
  | "records"
  | "recordTemplates"
  | "schoolStats"
  | "search"
  | "customLists"
  | "examWeeks"
  | "setupGuide"
  | "marketingPages";

type Catalog = Record<string, unknown>;
type CatalogModule = Promise<{ default: Catalog }>;

const SHELL_LOADERS: Record<Locale, () => Promise<Catalog>> = {
  // English is bundled with i18next.ts; this only exists to keep the map total.
  en: async () => ({}),
  ar: async () => {
    const [shell, site] = await Promise.all([
      import("./locales/ar.json"),
      import("./locales/ar/site.json"),
    ]);
    return { ...shell.default, site: site.default };
  },
};

const AREA_LOADERS: Record<Locale, Record<CatalogArea, () => CatalogModule>> = {
  en: {
    adminPeople: () => import("./locales/en/adminPeople.json"),
    adminSchool: () => import("./locales/en/adminSchool.json"),
    finance: () => import("./locales/en/finance.json"),
    financeReports: () => import("./locales/en/financeReports.json"),
    payroll: () => import("./locales/en/payroll.json"),
    financeBanking: () => import("./locales/en/financeBanking.json"),
    principal: () => import("./locales/en/principal.json"),
    attendanceOffice: () => import("./locales/en/attendanceOffice.json"),
    platform: () => import("./locales/en/platform.json"),
    platformLicensing: () => import("./locales/en/platformLicensing.json"),
    schoolLicense: () => import("./locales/en/schoolLicense.json"),
    onboarding: () => import("./locales/en/onboarding.json"),
    academicGrading: () => import("./locales/en/academicGrading.json"),
    records: () => import("./locales/en/records.json"),
    recordTemplates: () => import("./locales/en/recordTemplates.json"),
    schoolStats: () => import("./locales/en/schoolStats.json"),
    search: () => import("./locales/en/search.json"),
    customLists: () => import("./locales/en/customLists.json"),
    examWeeks: () => import("./locales/en/examWeeks.json"),
    setupGuide: () => import("./locales/en/setupGuide.json"),
    marketingPages: () => import("./locales/en/marketingPages.json"),
  },
  ar: {
    adminPeople: () => import("./locales/ar/adminPeople.json"),
    adminSchool: () => import("./locales/ar/adminSchool.json"),
    finance: () => import("./locales/ar/finance.json"),
    financeReports: () => import("./locales/ar/financeReports.json"),
    payroll: () => import("./locales/ar/payroll.json"),
    financeBanking: () => import("./locales/ar/financeBanking.json"),
    principal: () => import("./locales/ar/principal.json"),
    attendanceOffice: () => import("./locales/ar/attendanceOffice.json"),
    platform: () => import("./locales/ar/platform.json"),
    platformLicensing: () => import("./locales/ar/platformLicensing.json"),
    schoolLicense: () => import("./locales/ar/schoolLicense.json"),
    onboarding: () => import("./locales/ar/onboarding.json"),
    academicGrading: () => import("./locales/ar/academicGrading.json"),
    records: () => import("./locales/ar/records.json"),
    recordTemplates: () => import("./locales/ar/recordTemplates.json"),
    schoolStats: () => import("./locales/ar/schoolStats.json"),
    search: () => import("./locales/ar/search.json"),
    customLists: () => import("./locales/ar/customLists.json"),
    examWeeks: () => import("./locales/ar/examWeeks.json"),
    setupGuide: () => import("./locales/ar/setupGuide.json"),
    marketingPages: () => import("./locales/ar/marketingPages.json"),
  },
};

/** In-flight or settled loads, keyed `locale:shell` / `locale:area`, so each chunk loads once. */
const loads = new Map<string, Promise<void>>([["en:shell", Promise.resolve()]]);
/** Areas some route has needed this session; a language switch preloads all of them. */
const requestedAreas = new Set<CatalogArea>();

function load(key: string, fetchBundle: () => Promise<Catalog>): Promise<void> {
  let pending = loads.get(key);
  if (!pending) {
    const locale = key.slice(0, key.indexOf(":"));
    pending = fetchBundle().then((bundle) => {
      i18next.addResourceBundle(locale, "translation", bundle, true, true);
    });
    // A failed chunk (offline, deploy mid-session) may be retried by the next caller.
    pending.catch(() => loads.delete(key));
    loads.set(key, pending);
  }
  return pending;
}

function ensureCatalogs(locale: string, areas: Iterable<CatalogArea>): Promise<void> {
  // The dev-only pseudo-locale is registered whole in i18next.ts; nothing to fetch for it.
  if (!isSupportedLocale(locale)) return Promise.resolve();
  // `locale` and `area` are narrowed to the closed `Locale` / `CatalogArea` unions, so these are
  // lookups into fixed local maps, not property access driven by untrusted input.
  // eslint-disable-next-line security/detect-object-injection
  const shell = load(`${locale}:shell`, SHELL_LOADERS[locale]);
  const areaLoads = [...areas].map((area) =>
    load(`${locale}:${area}`, async () => ({
      // eslint-disable-next-line security/detect-object-injection
      [area]: (await AREA_LOADERS[locale][area]()).default,
    })),
  );
  return Promise.all([shell, ...areaLoads]).then(() => undefined);
}

/** Loads the given areas for the active language (used by lazy routes). */
export function loadCatalogAreas(areas: readonly CatalogArea[]): Promise<void> {
  for (const area of areas) requestedAreas.add(area);
  return ensureCatalogs(i18next.language, areas);
}

/**
 * Loads the given areas for each of `locales` (unsupported ones are skipped), not only the active
 * one — for strings matched in more than one language, like the global search's destination
 * keywords. The areas are also remembered for a later language switch, as with `loadCatalogAreas`.
 */
export function loadCatalogAreasIn(
  locales: readonly string[],
  areas: readonly CatalogArea[],
): Promise<void> {
  for (const area of areas) requestedAreas.add(area);
  return Promise.all([...new Set(locales)].map((locale) => ensureCatalogs(locale, areas))).then(
    () => undefined,
  );
}

/** Loads everything `locale` needs so far (shell + requested areas); await before switching to it. */
export function prepareLocale(locale: string): Promise<void> {
  return ensureCatalogs(locale, requestedAreas);
}
