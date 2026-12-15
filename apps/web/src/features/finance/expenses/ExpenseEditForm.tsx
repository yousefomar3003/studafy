import { ApiError } from "@studafy/api-client";
import { Button, Input, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";

import { useTranslation } from "../../../lib/i18n";
import { BudgetWarning } from "../budgets/BudgetWarning";

import { AccountField } from "./AccountField";
import { useUpdateExpense } from "./mutations";
import { EXPENSE_ACCOUNTS_QUERY_KEY, fetchExpenseAccountOptions } from "./queries";

import type { Expense } from "./queries";
import type { FormEvent } from "react";

export interface ExpenseEditFormProps {
  expense: Expense;
  onSaved: (expense: Expense) => void;
  onCancel: () => void;
}

/** Corrects a draft expense's category, vendor, amount, date or description (sent to ERPNext). */
export function ExpenseEditForm({ expense, onSaved, onCancel }: ExpenseEditFormProps) {
  const { t } = useTranslation();
  const { show } = useToast();
  const update = useUpdateExpense(expense.id);
  const descriptionId = useId();
  const [category, setCategory] = useState(expense.category);
  const [vendor, setVendor] = useState(expense.vendor);
  const [amount, setAmount] = useState(expense.amount);
  const [expenseDate, setExpenseDate] = useState(expense.expense_date);
  const [description, setDescription] = useState(expense.description ?? "");
  const accountOptions = useQuery({
    queryKey: EXPENSE_ACCOUNTS_QUERY_KEY,
    queryFn: fetchExpenseAccountOptions,
    staleTime: 5 * 60_000,
  });

  const amountValue = Number(amount);
  const valid =
    category.trim() !== "" &&
    vendor.trim() !== "" &&
    Number.isFinite(amountValue) &&
    amountValue > 0 &&
    expenseDate !== "";

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    update.mutate(
      {
        category: category.trim(),
        vendor: vendor.trim(),
        amount: amountValue,
        currency: expense.currency,
        expense_date: expenseDate,
        description: description.trim() || undefined,
      },
      {
        onSuccess: (saved) => {
          show({ variant: "success", title: t("finance.expenses.edit.savedToast") });
          onSaved(saved);
        },
        onError: (error) =>
          show({
            variant: "error",
            title: t("finance.expenses.edit.error"),
            description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
          }),
      },
    );
  }

  return (
    <form
      className="expenses-form"
      onSubmit={handleSubmit}
      aria-label={t("finance.expenses.edit.label")}
    >
      <AccountField
        label={t("finance.expenses.categoryField.default")}
        accounts={accountOptions.data?.expense_accounts}
        failed={accountOptions.isError}
        value={category}
        onChange={setCategory}
      />
      <Input
        label={t("finance.common.vendor")}
        value={vendor}
        onChange={(event) => setVendor(event.target.value)}
        required
      />
      <Input
        label={t("finance.common.amount")}
        inputMode="decimal"
        value={amount}
        suffix={expense.currency}
        onChange={(event) => setAmount(event.target.value)}
        required
      />
      <BudgetWarning
        account={category}
        amount={amount}
        date={expenseDate}
        currency={expense.currency}
      />
      <Input
        type="date"
        label={t("finance.common.date")}
        value={expenseDate}
        onChange={(event) => setExpenseDate(event.target.value)}
        required
      />
      <div className="sf-field">
        <label className="sf-field__label" htmlFor={descriptionId}>
          {t("finance.common.description")}
        </label>
        <div className="sf-input">
          <textarea
            id={descriptionId}
            className="sf-input__control"
            rows={3}
            maxLength={1000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>
      </div>
      <div className="expenses-form__actions">
        <Button type="button" variant="tertiary" onClick={onCancel}>
          {t("finance.common.cancel")}
        </Button>
        <Button type="submit" loading={update.isPending} disabled={!valid}>
          {t("finance.expenses.edit.save")}
        </Button>
      </div>
    </form>
  );
}
