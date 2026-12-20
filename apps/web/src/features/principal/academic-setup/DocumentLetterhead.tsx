import { useQuery } from "@tanstack/react-query";

import { api } from "../../../lib/api";

import type { components } from "@studafy/api-client";

export type SchoolLetterhead = components["schemas"]["SchoolLetterhead"];

/** The logo URL lasts five minutes; refetch a little before it runs out. */
const LETTERHEAD_STALE_MS = 4 * 60 * 1000;

/**
 * The school's letterhead (000308): address, phone and logo, for the top of a certificate or
 * transcript. The document keeps the school name it was issued with; this adds what the school
 * prints under it today. Any failure leaves the letterhead off: the document still shows.
 */
export function useSchoolLetterhead() {
  return useQuery({
    queryKey: ["school", "letterhead"],
    queryFn: async (): Promise<SchoolLetterhead | null> => {
      const { data } = await api.GET("/api/schools/current/letterhead");
      return data ?? null;
    },
    staleTime: LETTERHEAD_STALE_MS,
    retry: false,
  });
}

/** The school's logo, shown only once its malware scan has cleared it (the URL is there then). */
export function DocumentLogo({ letterhead }: { letterhead: SchoolLetterhead | null | undefined }) {
  if (!letterhead?.logo_url) return null;
  // Decorative: the school's name is printed right beside it.
  return <img className="ag-certificate__logo" src={letterhead.logo_url} alt="" />;
}

/** Address and phone on one line, as the school's receipts and payslips print them. */
export function DocumentContact({
  letterhead,
}: {
  letterhead: SchoolLetterhead | null | undefined;
}) {
  const address = letterhead?.address?.trim().replace(/\s*\n\s*/g, ", ") || null;
  const phone = letterhead?.phone?.trim() || null;
  if (!address && !phone) return null;
  return (
    <p className="ag-certificate__contact">
      {address}
      {address && phone ? " - " : null}
      {/* A phone number reads left to right inside an Arabic document too. */}
      {phone ? <bdi dir="ltr">{phone}</bdi> : null}
    </p>
  );
}
