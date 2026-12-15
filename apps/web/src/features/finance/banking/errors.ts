import { ApiError } from "@studafy/api-client";

/** The API's problem detail (its own words on what to fix), else `fallback`. */
export function apiErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  return error.detail ?? error.title;
}
