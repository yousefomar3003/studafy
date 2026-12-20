import type { SelectOption } from "@studafy/ui";

/**
 * The time zones a school can pick, for the settings page and the setup wizard. Only names the
 * settings API accepts (`timezoneSchema` in apps/api/src/modules/tenancy/settings/schemas.ts:
 * `Area/City`, letters and underscores) are offered, so a pick never fails to save.
 */
export const SAVABLE_TIMEZONE = /^[A-Za-z]+\/[A-Za-z_]+$/;

/** Used where the runtime cannot list its zones: the region's schools first, then the world's. */
const FALLBACK_ZONES = [
  "Asia/Amman",
  "Asia/Riyadh",
  "Asia/Dubai",
  "Asia/Kuwait",
  "Asia/Qatar",
  "Asia/Bahrain",
  "Asia/Muscat",
  "Asia/Baghdad",
  "Asia/Beirut",
  "Asia/Damascus",
  "Asia/Hebron",
  "Asia/Jerusalem",
  "Asia/Aden",
  "Africa/Cairo",
  "Africa/Casablanca",
  "Africa/Tunis",
  "Africa/Algiers",
  "Africa/Tripoli",
  "Africa/Khartoum",
  "Europe/Istanbul",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Asia/Karachi",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

function availableZones(): string[] {
  try {
    const zones = Intl.supportedValuesOf("timeZone");
    if (zones.length > 0) return zones;
  } catch {
    // Older runtimes have no supportedValuesOf: the short list below still covers the region.
  }
  return FALLBACK_ZONES;
}

/** `GMT+03:00` (or `GMT`) for the zone today. */
function offsetOf(zone: string): string {
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
      .formatToParts(new Date())
      .find((p) => p.type === "timeZoneName");
    return part?.value ?? "";
  } catch {
    return "";
  }
}

/** "Amman — Asia/Amman (GMT+03:00)": the city first, so typing a city's name jumps to it. */
export function timezoneLabel(zone: string): string {
  const city = (zone.split("/").pop() ?? zone).replaceAll("_", " ");
  const offset = offsetOf(zone);
  return offset ? `${city} — ${zone} (${offset})` : `${city} — ${zone}`;
}

let cached: SelectOption[] | undefined;

/**
 * Every savable zone, sorted by city. `current` (the school's saved zone) is kept even when this
 * browser does not list it, so opening the form never drops a value it cannot show.
 */
export function timezoneOptions(current?: string): SelectOption[] {
  cached ??= availableZones()
    .filter((zone) => SAVABLE_TIMEZONE.test(zone))
    .map((zone) => ({ value: zone, label: timezoneLabel(zone) }))
    .sort((a, b) => a.label.localeCompare(b.label, "en"));
  if (!current || cached.some((option) => option.value === current)) return cached;
  return [{ value: current, label: timezoneLabel(current) }, ...cached];
}
