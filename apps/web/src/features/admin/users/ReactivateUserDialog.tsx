import { ApiError } from "@studafy/api-client";
import { Button, Modal, useToast } from "@studafy/ui";

import { useTranslation } from "../../../lib/i18n";

import { accountLabel } from "./DeactivateUserDialog";
import { useReactivateUser } from "./mutations";

import type { AccountTarget } from "./DeactivateUserDialog";

export interface ReactivateUserDialogProps {
  user: AccountTarget | null;
  onClose: () => void;
}

/** Confirms before switching a deactivated account back on (`PATCH /api/users/{userId}`, `user:update`). */
export function ReactivateUserDialog({ user, onClose }: ReactivateUserDialogProps) {
  const { t } = useTranslation();
  const { show } = useToast();
  const reactivate = useReactivateUser();

  function handleConfirm() {
    if (!user) return;
    reactivate.mutate(user.id, {
      onSuccess: () => {
        show({
          variant: "success",
          title: t("adminPeople.users.reactivate.successToast", {
            name: user.display_name ?? user.email ?? "",
          }),
        });
        onClose();
      },
      onError: (error) =>
        show({
          variant: "error",
          title: t("adminPeople.users.reactivate.error"),
          description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
        }),
    });
  }

  return (
    <Modal
      open={user !== null}
      onClose={onClose}
      title={t("adminPeople.users.reactivate.title")}
      description={user ? accountLabel(user) : undefined}
    >
      <Modal.Body>
        <p>{t("adminPeople.users.reactivate.body")}</p>
      </Modal.Body>
      <Modal.Footer>
        <Button type="button" variant="tertiary" onClick={onClose}>
          {t("adminPeople.common.cancel")}
        </Button>
        <Button type="button" loading={reactivate.isPending} onClick={handleConfirm}>
          {t("adminPeople.users.reactivate.confirm")}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
