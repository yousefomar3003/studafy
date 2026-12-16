import { PERMISSIONS } from "@studafy/constants";
import { Button, Input, Modal, Select, useToast } from "@studafy/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { apiErrorMessage } from "../banking/errors";
import { FinanceDataGrid, FinancePageHeader, useMoney } from "../shared";

import {
  BOXES_QUERY_KEY,
  createBox,
  CUSTODIANS_QUERY_KEY,
  fetchBoxes,
  fetchCustodians,
  PETTY_CASH_QUERY_KEY,
} from "./queries";

import "../banking/banking.css";

import type { PettyCashBox } from "./queries";
import type { DataGridColumn } from "@studafy/ui";
import type { FormEvent } from "react";

/** Float limits are typed before the box's currency is known; the API checks the precision. */
function isPositiveDecimal(text: string): boolean {
  return /^[\d.]+$/u.test(text) && text.split(".").length <= 2 && Number(text) > 0;
}

/**
 * Petty cash boxes (`/portal/finance/petty-cash`), gated by `billing:read`. A box is an ERPNext
 * Cash ledger held by one staff member, topped up from a bank account and spent through the
 * expenses form; its page has the top-ups, counts and statement.
 */
export default function PettyCashPage() {
  const { t } = useTranslation();
  const canManage = usePermissions().has(PERMISSIONS.BILLING_UPDATE);
  const [adding, setAdding] = useState(false);
  const boxes = useQuery({ queryKey: BOXES_QUERY_KEY, queryFn: fetchBoxes });
  const { money: formatMoney } = useMoney();

  const money = (box: PettyCashBox, value: string | null) => formatMoney(value, box.currency);
  const columns: DataGridColumn<PettyCashBox>[] = [
    {
      id: "name",
      header: t("financeBanking.pettyCash.box"),
      renderCell: (row) => <Link to={`/portal/finance/petty-cash/${row.id}`}>{row.name}</Link>,
    },
    {
      id: "custodian",
      header: t("financeBanking.pettyCash.custodian"),
      renderCell: (row) => row.custodian?.display_name ?? "—",
    },
    {
      id: "balance",
      header: t("financeBanking.pettyCash.balance"),
      align: "end",
      renderCell: (row) => money(row, row.balance),
    },
    {
      id: "float",
      header: t("financeBanking.pettyCash.floatLimit"),
      align: "end",
      renderCell: (row) => money(row, row.float_limit),
    },
    {
      id: "count",
      header: t("financeBanking.pettyCash.lastCount"),
      renderCell: (row) =>
        row.last_count
          ? t("financeBanking.pettyCash.lastCountValue", {
              date: row.last_count.count_date,
              difference: formatMoney(row.last_count.difference, row.currency),
            })
          : t("financeBanking.pettyCash.neverCounted"),
    },
    {
      id: "status",
      header: t("financeBanking.common.status"),
      renderCell: (row) =>
        row.is_active ? t("financeBanking.pettyCash.active") : t("financeBanking.pettyCash.closed"),
    },
  ];

  return (
    <div className="banking-page">
      <FinancePageHeader
        helpTo={helpPath("petty-cash")}
        title={t("financeBanking.pettyCash.title")}
        description={t("financeBanking.pettyCash.intro")}
        links={[
          { label: t("financeBanking.pettyCash.bankAccountsLink"), to: "/portal/finance/banking" },
        ]}
        primaryAction={
          canManage
            ? { label: t("financeBanking.pettyCash.add"), onClick: () => setAdding(true) }
            : undefined
        }
      />

      <FinanceDataGrid
        caption={t("financeBanking.pettyCash.caption")}
        columns={columns}
        rows={boxes.data ?? []}
        getRowId={(row) => row.id}
        getRowLabel={(row) => row.name}
        loading={boxes.isPending}
        empty={
          boxes.isError
            ? t("financeBanking.pettyCash.loadError")
            : t("financeBanking.pettyCash.empty")
        }
      />

      {adding ? <AddBoxModal onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

function AddBoxModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { show } = useToast();
  const queryClient = useQueryClient();
  const custodians = useQuery({ queryKey: CUSTODIANS_QUERY_KEY, queryFn: fetchCustodians });
  const [name, setName] = useState("");
  const [custodian, setCustodian] = useState("");
  const [floatInput, setFloatInput] = useState("");

  const floatText = floatInput.trim();
  const floatValid = floatText === "" || isPositiveDecimal(floatText);
  const canSubmit = name.trim() !== "" && floatValid;

  const create = useMutation({
    mutationFn: createBox,
    onSuccess: (box) => {
      void queryClient.invalidateQueries({ queryKey: PETTY_CASH_QUERY_KEY });
      show({
        variant: "success",
        title: t("financeBanking.pettyCash.added", { ledger: box.gl_account }),
      });
      onClose();
    },
    onError: (error) =>
      show({
        variant: "error",
        title: t("financeBanking.pettyCash.addError"),
        description: apiErrorMessage(error, t("financeBanking.common.tryAgain")),
      }),
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit || create.isPending) return;
    create.mutate({
      name: name.trim(),
      custodian_user_id: custodian || null,
      float_limit: floatText === "" ? null : Number(floatText),
    });
  }

  return (
    <Modal open onClose={onClose} title={t("financeBanking.pettyCash.addTitle")}>
      <form onSubmit={handleSubmit} noValidate>
        <Modal.Body>
          <div className="banking-form">
            <Input
              label={t("financeBanking.pettyCash.name")}
              value={name}
              onChange={(event) => setName(event.target.value)}
              helperText={t("financeBanking.pettyCash.nameHelper")}
              maxLength={100}
              required
            />
            <Select
              label={t("financeBanking.pettyCash.custodian")}
              options={[
                { value: "", label: t("financeBanking.pettyCash.noCustodian") },
                ...(custodians.data ?? []).map((person) => ({
                  value: person.id,
                  label: person.display_name,
                })),
              ]}
              value={custodian}
              onChange={setCustodian}
              helperText={
                custodians.isError ? t("financeBanking.pettyCash.custodiansError") : undefined
              }
            />
            <Input
              label={t("financeBanking.pettyCash.floatLimit")}
              inputMode="decimal"
              value={floatInput}
              onChange={(event) => setFloatInput(event.target.value)}
              helperText={t("financeBanking.pettyCash.floatHelper")}
              error={floatValid ? undefined : t("financeBanking.common.amountInvalid")}
            />
          </div>
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" variant="tertiary" onClick={onClose}>
            {t("financeBanking.common.cancel")}
          </Button>
          <Button type="submit" loading={create.isPending} disabled={!canSubmit}>
            {t("financeBanking.pettyCash.create")}
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}
