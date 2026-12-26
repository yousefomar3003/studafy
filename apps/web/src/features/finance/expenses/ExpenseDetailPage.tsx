import { ApiError } from "@studafy/api-client";
import { PERMISSIONS } from "@studafy/constants";
import { Button, Card, Modal, useToast } from "@studafy/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { FinancePageHeader, useMoney } from "../shared";

import { useExpenseAccountName } from "./account-names";
import { ExpenseEditForm } from "./ExpenseEditForm";
import { EXPENSE_DOCUMENT_TYPE_LABEL_KEYS, expenseStatusLabel, expenseStatusTone } from "./labels";
import {
  uploadFileToPresignedUrl,
  useConfirmExpenseAttachment,
  useDeleteExpense,
  useRequestExpenseUploadUrl,
  useSubmitExpense,
} from "./mutations";
import { expenseQueryKey, fetchExpense } from "./queries";

import "./expenses.css";

/**
 * Expense detail (`/portal/finance/expenses/:expenseId`), gated by `billing:read`. Exists mainly so
 * a receipt can actually be opened: `GET /api/finance/expenses/{expenseId}` resolves a pre-signed
 * download URL for the attachment (see `getExpense` in the API's `expenses/service.ts`), while the
 * list endpoint's own rows never do — see `queries.ts`'s `fetchExpensesPage` and
 * `NewExpensePage`'s doc comment on why the create response can't show one either.
 *
 * With `billing:update`: a draft can be corrected (ERPNext refuses edits to a submitted document,
 * so the page does not offer them) and posted to the ledger, and a receipt can be attached to one
 * that has none. A draft can also be deleted (with its ERPNext draft); a posted expense cannot.
 */
export default function ExpenseDetailPage() {
  const { t } = useTranslation();
  const { expenseId } = useParams<{ expenseId: string }>();
  const { show } = useToast();
  const { money } = useMoney();
  const accountName = useExpenseAccountName();
  const canUpdate = usePermissions().has(PERMISSIONS.BILLING_UPDATE);
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const navigate = useNavigate();
  const fileInputId = useId();
  const requestUploadUrl = useRequestExpenseUploadUrl();
  const confirmAttachment = useConfirmExpenseAttachment(expenseId ?? "");
  const submitExpense = useSubmitExpense(expenseId ?? "");
  const deleteExpense = useDeleteExpense(expenseId ?? "");
  const query = useQuery({
    queryKey: expenseQueryKey(expenseId ?? ""),
    queryFn: () => fetchExpense(expenseId as string),
    enabled: Boolean(expenseId),
  });

  const expense = query.data;

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: expenseQueryKey(expenseId ?? "") });
    void queryClient.invalidateQueries({ queryKey: ["finance", "expenses"] });
  }

  function post() {
    submitExpense.mutate(undefined, {
      onSuccess: () => {
        show({ variant: "success", title: t("finance.expenses.detail.postedToast") });
        refresh();
      },
      onError: (error) =>
        show({
          variant: "error",
          title: t("finance.expenses.detail.postError"),
          description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
        }),
    });
  }

  function remove() {
    deleteExpense.mutate(undefined, {
      onSuccess: () => {
        show({ variant: "success", title: t("finance.expenses.detail.deletedToast") });
        setConfirmingDelete(false);
        queryClient.removeQueries({ queryKey: expenseQueryKey(expenseId ?? "") });
        void queryClient.invalidateQueries({ queryKey: ["finance", "expenses"] });
        navigate("/portal/finance/expenses");
      },
      onError: (error) => {
        setConfirmingDelete(false);
        // A 409 means it was posted in the meantime: show it as it now is.
        refresh();
        show({
          variant: "error",
          title: t("finance.expenses.detail.deleteError"),
          description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
        });
      },
    });
  }

  async function attach(file: File) {
    setUploading(true);
    try {
      const upload = await requestUploadUrl.mutateAsync({
        file_name: file.name,
        content_type: file.type || undefined,
      });
      await uploadFileToPresignedUrl(upload.upload_url, file);
      await confirmAttachment.mutateAsync(upload.storage_key);
      show({ variant: "success", title: t("finance.expenses.detail.attachedToast") });
      refresh();
    } catch (error) {
      show({
        variant: "error",
        title: t("finance.expenses.detail.attachError"),
        description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
      });
    } finally {
      setUploading(false);
    }
  }

  return (
    <>
      {query.isPending ? (
        <p>{t("finance.common.loading")}</p>
      ) : query.isError || !expense ? (
        <p role="alert">{t("finance.expenses.detail.loadError")}</p>
      ) : (
        <>
          <FinancePageHeader
            title={accountName(expense.category)}
            description={t(EXPENSE_DOCUMENT_TYPE_LABEL_KEYS[expense.document_type])}
            badge={
              <span
                className="expenses-status-pill"
                data-tone={expenseStatusTone(expense.erpnext_status)}
              >
                {expenseStatusLabel(expense.erpnext_status, t)}
              </span>
            }
          />
          <Card as="section" aria-label={t("finance.expenses.detail.label")}>
            <Card.Body>
              <dl className="expenses-detail__summary">
                <div>
                  <dt>{t("finance.common.vendor")}</dt>
                  <dd>{expense.vendor}</dd>
                </div>
                <div>
                  <dt>{t("finance.common.amount")}</dt>
                  <dd>{money(expense.amount, expense.currency)}</dd>
                </div>
                <div>
                  <dt>{t("finance.common.date")}</dt>
                  <dd>{expense.expense_date}</dd>
                </div>
                <div>
                  <dt>{t("finance.common.erpnextDocument")}</dt>
                  <dd>{expense.erpnext_name ?? "—"}</dd>
                </div>
              </dl>

              {expense.description ? <p>{expense.description}</p> : null}

              {canUpdate && expense.erpnext_status === "draft" ? (
                editing ? (
                  <ExpenseEditForm
                    expense={expense}
                    onSaved={() => {
                      setEditing(false);
                      refresh();
                    }}
                    onCancel={() => setEditing(false)}
                  />
                ) : (
                  <div className="expenses-detail__draft">
                    <p>{t("finance.expenses.detail.postHint")}</p>
                    <div className="expenses-form__actions">
                      <Button type="button" variant="secondary" onClick={() => setEditing(true)}>
                        {t("finance.expenses.detail.edit")}
                      </Button>
                      <Button type="button" loading={submitExpense.isPending} onClick={post}>
                        {t("finance.expenses.detail.post")}
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        onClick={() => setConfirmingDelete(true)}
                      >
                        {t("finance.expenses.detail.delete")}
                      </Button>
                    </div>
                  </div>
                )
              ) : null}

              {expense.attachment_url ? (
                <a
                  className="sf-button sf-button--secondary"
                  href={expense.attachment_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("finance.expenses.detail.viewReceipt")}
                </a>
              ) : (
                <>
                  <p className="expenses-detail__no-attachment">
                    {t("finance.expenses.detail.noReceipt")}
                  </p>
                  {canUpdate && expense.erpnext_status !== "cancelled" ? (
                    <div className="sf-field">
                      <label className="sf-field__label" htmlFor={fileInputId}>
                        {t("finance.expenses.detail.attachReceipt")}
                      </label>
                      <input
                        id={fileInputId}
                        type="file"
                        accept="image/*,application/pdf"
                        disabled={uploading}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (file) void attach(file);
                        }}
                      />
                      {uploading ? (
                        <p role="status">{t("finance.expenses.detail.uploading")}</p>
                      ) : null}
                    </div>
                  ) : null}
                </>
              )}
            </Card.Body>
          </Card>
          {confirmingDelete ? (
            <Modal
              open
              onClose={() => setConfirmingDelete(false)}
              title={t("finance.expenses.detail.deleteTitle")}
              description={t("finance.expenses.detail.deleteDescription")}
            >
              <Modal.Footer>
                <Button type="button" variant="tertiary" onClick={() => setConfirmingDelete(false)}>
                  {t("finance.common.cancel")}
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  loading={deleteExpense.isPending}
                  onClick={remove}
                >
                  {t("finance.expenses.detail.delete")}
                </Button>
              </Modal.Footer>
            </Modal>
          ) : null}
        </>
      )}
    </>
  );
}
