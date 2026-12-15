import { ApiError } from "@studafy/api-client";
import { Button, Input, Modal, useToast } from "@studafy/ui";
import { useState } from "react";

import { useTranslation } from "../../../lib/i18n";

import { useAddOpeningBalance } from "./queries";

import type { FormEvent } from "react";

/**
 * One opening balance for one student, from their finance page: what they owed before the school
 * moved to Studafy. Posted to ERPNext by the billing worker like an imported row; the same amount,
 * date and description twice is one balance, not two.
 */
export function AddOpeningBalanceModal({
  studentId,
  open,
  onClose,
}: {
  studentId: string;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { show } = useToast();
  const add = useAddOpeningBalance(studentId);
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [touched, setTouched] = useState(false);

  const value = Number(amount.trim().replace(/,/g, ""));
  const amountValid = amount.trim() !== "" && Number.isFinite(value) && value > 0;

  function close() {
    setAmount("");
    setDescription("");
    setDueDate("");
    setTouched(false);
    onClose();
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (!amountValid) return;
    add.mutate(
      {
        amount: value,
        description: description.trim() || null,
        original_due_date: dueDate || null,
      },
      {
        onSuccess: (detail) => {
          show({
            variant: "success",
            title:
              detail.create_rows > 0
                ? t("finance.openingBalances.manual.addedToast")
                : t("finance.openingBalances.manual.existsToast"),
          });
          close();
        },
        onError: (error) =>
          show({
            variant: "error",
            title: t("finance.openingBalances.manual.error"),
            description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
          }),
      },
    );
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={t("finance.openingBalances.manual.title")}
      description={t("finance.openingBalances.manual.description")}
    >
      <form onSubmit={submit} noValidate>
        <Modal.Body>
          <Input
            label={t("finance.common.amount")}
            inputMode="decimal"
            required
            value={amount}
            error={
              touched && !amountValid
                ? t("finance.openingBalances.manual.amountInvalid")
                : undefined
            }
            onChange={(event) => setAmount(event.target.value)}
          />
          <Input
            label={t("finance.common.description")}
            maxLength={140}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
          <Input
            type="date"
            label={t("finance.openingBalances.columns.originalDue")}
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
          />
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" variant="tertiary" onClick={close}>
            {t("finance.common.cancel")}
          </Button>
          <Button type="submit" loading={add.isPending}>
            {t("finance.openingBalances.manual.add")}
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}
