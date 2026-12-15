import { api } from "../../../lib/api";

import type { components } from "@studafy/api-client";

type Schemas = components["schemas"];

export type PettyCashBox = Schemas["FinancePettyCashBox"];
export type CreateBoxBody = Schemas["FinanceCreatePettyCashBoxBody"];
export type UpdateBoxBody = Schemas["FinanceUpdatePettyCashBoxBody"];
export type Custodian = Schemas["FinancePettyCashCustodian"];
export type TopUpBody = Schemas["FinancePettyCashTopUpBody"];
export type JournalResult = Schemas["FinancePettyCashJournalResult"];
export type CountBody = Schemas["FinancePettyCashCountBody"];
export type CashCount = Schemas["FinancePettyCashCount"];
export type BoxStatement = Schemas["FinancePettyCashStatement"];
export type BoxStatementRow = Schemas["FinancePettyCashStatementRow"];

/** Everything under this key is refetched after a top-up, a count or an edit. */
export const PETTY_CASH_QUERY_KEY = ["finance", "petty-cash"] as const;
export const BOXES_QUERY_KEY = [...PETTY_CASH_QUERY_KEY, "boxes"] as const;
export const CUSTODIANS_QUERY_KEY = [...PETTY_CASH_QUERY_KEY, "custodians"] as const;

export function boxQueryKey(boxId: string) {
  return [...BOXES_QUERY_KEY, boxId] as const;
}

export async function fetchBoxes(): Promise<PettyCashBox[]> {
  const { data } = await api.GET("/api/finance/petty-cash/boxes");
  if (!data) throw new Error("Petty cash boxes unavailable.");
  return data.boxes as PettyCashBox[];
}

export async function fetchBox(boxId: string): Promise<PettyCashBox> {
  const { data } = await api.GET("/api/finance/petty-cash/boxes/{boxId}", {
    params: { path: { boxId } },
  });
  if (!data) throw new Error("Petty cash box not found.");
  return data as PettyCashBox;
}

/** Staff who can hold a box. Needs `billing:update`: only someone who can make a box asks. */
export async function fetchCustodians(): Promise<Custodian[]> {
  const { data } = await api.GET("/api/finance/petty-cash/custodians");
  if (!data) throw new Error("Custodians unavailable.");
  return data.custodians as Custodian[];
}

export async function createBox(body: CreateBoxBody): Promise<PettyCashBox> {
  const { data } = await api.POST("/api/finance/petty-cash/boxes", { body });
  if (!data) throw new Error("Creating the box returned no data.");
  return data as PettyCashBox;
}

export async function updateBox(boxId: string, body: UpdateBoxBody): Promise<PettyCashBox> {
  const { data } = await api.PATCH("/api/finance/petty-cash/boxes/{boxId}", {
    params: { path: { boxId } },
    body,
  });
  if (!data) throw new Error("Updating the box returned no data.");
  return data as PettyCashBox;
}

export async function topUpBox(boxId: string, body: TopUpBody): Promise<JournalResult> {
  const { data } = await api.POST("/api/finance/petty-cash/boxes/{boxId}/top-ups", {
    params: { path: { boxId } },
    body,
  });
  if (!data) throw new Error("The top-up returned no data.");
  return data as JournalResult;
}

export async function recordCount(boxId: string, body: CountBody): Promise<CashCount> {
  const { data } = await api.POST("/api/finance/petty-cash/boxes/{boxId}/counts", {
    params: { path: { boxId } },
    body,
  });
  if (!data) throw new Error("The count returned no data.");
  return data as CashCount;
}

export async function fetchCounts(boxId: string): Promise<CashCount[]> {
  const { data } = await api.GET("/api/finance/petty-cash/boxes/{boxId}/counts", {
    params: { path: { boxId } },
  });
  if (!data) throw new Error("Cash counts unavailable.");
  return data.counts as CashCount[];
}

export async function fetchBoxStatement(
  boxId: string,
  fromDate: string,
  toDate: string,
): Promise<BoxStatement> {
  const { data } = await api.GET("/api/finance/petty-cash/boxes/{boxId}/statement", {
    params: {
      path: { boxId },
      query: { from_date: fromDate || undefined, to_date: toDate || undefined },
    },
  });
  if (!data) throw new Error("Box statement unavailable.");
  return data as BoxStatement;
}
