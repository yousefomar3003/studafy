import { PERMISSIONS } from "@studafy/constants";
import { Button, Checkbox, Table, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { FinancePageHeader, FinanceToolbar } from "../shared";

import { useUpdateSupplier } from "./mutations";
import { fetchSuppliers, supplierKeys } from "./queries";
import { SupplierDialog, supplierErrorDetail } from "./SupplierDialog";

import type { Supplier } from "./queries";

/**
 * The school's suppliers (`/portal/finance/expenses/suppliers`), gated by `billing:read`: who a
 * supplier bill can be from. They live in the school's ERPNext accounts; finance (`billing:update`)
 * adds, renames and disables them here. A disabled supplier keeps its bills but is not offered for
 * new ones.
 */
export default function SuppliersPage() {
  const { t } = useTranslation();
  const { show } = useToast();
  const canEdit = usePermissions().has(PERMISSIONS.BILLING_UPDATE);
  const [includeDisabled, setIncludeDisabled] = useState(false);
  const [dialog, setDialog] = useState<{ supplier?: Supplier } | null>(null);
  const update = useUpdateSupplier();
  const suppliers = useQuery({
    queryKey: supplierKeys.list(includeDisabled),
    queryFn: () => fetchSuppliers(includeDisabled),
  });

  function toggleDisabled(supplier: Supplier) {
    update.mutate(
      { id: supplier.id, body: { disabled: !supplier.disabled } },
      {
        onSuccess: (saved) =>
          show({
            variant: "success",
            title: saved.disabled
              ? t("finance.suppliers.disabledToast")
              : t("finance.suppliers.enabledToast"),
          }),
        onError: (error) =>
          show({
            variant: "error",
            title: t("finance.suppliers.saveError"),
            description: supplierErrorDetail(error, t),
          }),
      },
    );
  }

  return (
    <>
      <FinancePageHeader
        title={t("finance.suppliers.title")}
        description={t("finance.suppliers.intro")}
        backTo="/portal/finance/expenses"
        primaryAction={
          canEdit ? { label: t("finance.suppliers.add"), onClick: () => setDialog({}) } : undefined
        }
      />

      <FinanceToolbar>
        <Checkbox
          label={t("finance.suppliers.includeDisabled")}
          checked={includeDisabled}
          onChange={(event) => setIncludeDisabled(event.target.checked)}
        />
      </FinanceToolbar>

      <div className="finance-table">
        <Table caption={t("finance.suppliers.listTitle")}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t("finance.suppliers.name")}</Table.HeaderCell>
              <Table.HeaderCell>{t("finance.suppliers.taxId")}</Table.HeaderCell>
              <Table.HeaderCell>{t("finance.suppliers.status")}</Table.HeaderCell>
              {canEdit ? (
                <Table.HeaderCell>{t("finance.suppliers.actions")}</Table.HeaderCell>
              ) : null}
            </Table.Row>
          </Table.Header>
          <Table.Body
            columnCount={canEdit ? 4 : 3}
            loading={suppliers.isPending}
            empty={
              suppliers.isError ? t("finance.suppliers.loadError") : t("finance.suppliers.empty")
            }
          >
            {(suppliers.data ?? []).map((supplier) => (
              <Table.Row key={supplier.id}>
                <Table.Cell>
                  <bdi>{supplier.supplier_name}</bdi>
                </Table.Cell>
                <Table.Cell>{supplier.tax_id ?? "—"}</Table.Cell>
                <Table.Cell>
                  {supplier.disabled
                    ? t("finance.suppliers.disabled")
                    : t("finance.suppliers.active")}
                </Table.Cell>
                {canEdit ? (
                  <Table.Cell>
                    <Button
                      type="button"
                      variant="tertiary"
                      onClick={() => setDialog({ supplier })}
                    >
                      {t("finance.suppliers.edit")}
                    </Button>
                    <Button
                      type="button"
                      variant="tertiary"
                      onClick={() => toggleDisabled(supplier)}
                    >
                      {supplier.disabled
                        ? t("finance.suppliers.enable")
                        : t("finance.suppliers.disable")}
                    </Button>
                  </Table.Cell>
                ) : null}
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      </div>

      {dialog ? (
        <SupplierDialog supplier={dialog.supplier} onClose={() => setDialog(null)} />
      ) : null}
    </>
  );
}
