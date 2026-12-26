import { ApiError } from "@studafy/api-client";
import { normalizePhoneNumber } from "@studafy/student-import";
import { Button, Input, Modal, Select, useToast } from "@studafy/ui";
import { useEffect, useState } from "react";

import { useTranslation } from "../../../lib/i18n";

import { useUpdateUser, useUpdateUserRole } from "./mutations";
import { ASSIGNABLE_ROLES, editUserSchema, fieldErrors, ROLE_LABEL_KEYS } from "./schema";

import type { UserWithRoles } from "./queries";
import type { EditUserValues } from "./schema";
import type { Role } from "@studafy/constants";
import type { FormEvent } from "react";

const EMPTY_VALUES: EditUserValues = { display_name: "", phone: "", role: ASSIGNABLE_ROLES[0]! };

/** The account being edited. Screens other than Users may not know its roles (Parents). */
export type EditableUser = Pick<UserWithRoles, "id" | "display_name" | "email" | "phone"> &
  Partial<Pick<UserWithRoles, "roles">>;

function valuesFor(user: EditableUser): EditUserValues {
  return {
    display_name: user.display_name ?? "",
    phone: user.phone ?? "",
    // Assignable-role narrowing (see schema.ts) means a platform role (SUPER_ADMIN, SUPPORT_AGENT)
    // won't appear in the picker; falling back to their current role keeps the field truthful
    // rather than silently substituting a different one the picker does offer. The cast is what
    // lets a platform role sit here; editUserSchema then refuses to save it.
    role: (user.roles?.[0] as EditUserValues["role"] | undefined) ?? ASSIGNABLE_ROLES[0]!,
  };
}

export interface EditUserModalProps {
  user: EditableUser | null;
  onClose: () => void;
  /** `role:assign`, and the screen knows the user's roles: shows the role picker. */
  canChangeRole?: boolean;
}

/**
 * Combines `PATCH /api/users/{userId}` (display name, phone) and `PATCH .../role` behind one save
 * action. Without `canChangeRole` only the name and phone are edited.
 */
export function EditUserModal({ user, onClose, canChangeRole = true }: EditUserModalProps) {
  const { t } = useTranslation();
  const { show } = useToast();
  const updateUser = useUpdateUser();

  const roleOptions = ASSIGNABLE_ROLES.map((role) => ({
    value: role,
    // eslint-disable-next-line security/detect-object-injection -- `role` comes from iterating this module's own fixed `ASSIGNABLE_ROLES` array, not user input
    label: t(ROLE_LABEL_KEYS[role]),
  }));
  const updateUserRole = useUpdateUserRole();

  const [values, setValues] = useState<EditUserValues>(() =>
    user ? valuesFor(user) : EMPTY_VALUES,
  );
  const [errors, setErrors] = useState<Partial<Record<keyof EditUserValues, string>>>({});

  useEffect(() => {
    if (user) {
      setValues(valuesFor(user));
      setErrors({});
    }
  }, [user]);

  function setField<K extends keyof EditUserValues>(key: K, value: EditUserValues[K]) {
    setValues((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  const saving = updateUser.isPending || updateUserRole.isPending;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!user) return;

    const showRole = canChangeRole && user.roles !== undefined;
    // A role that is not shown is not saved, so it is not checked either.
    const result = editUserSchema.safeParse(
      showRole ? values : { ...values, role: ASSIGNABLE_ROLES[0]! },
    );
    if (!result.success) {
      setErrors(fieldErrors(result.error));
      return;
    }

    const currentRole = user.roles?.[0] as Role | undefined;
    const tasks: Promise<unknown>[] = [];
    const nameChanged = result.data.display_name !== (user.display_name ?? "");
    const phone = result.data.phone === "" ? null : normalizePhoneNumber(result.data.phone);
    const phoneChanged = phone !== (user.phone ?? null);
    if (nameChanged || phoneChanged) {
      tasks.push(
        updateUser.mutateAsync({
          userId: user.id,
          ...(nameChanged ? { display_name: result.data.display_name } : {}),
          ...(phoneChanged ? { phone } : {}),
        }),
      );
    }
    if (showRole && result.data.role !== currentRole) {
      tasks.push(updateUserRole.mutateAsync({ userId: user.id, role: result.data.role }));
    }

    if (tasks.length === 0) {
      onClose();
      return;
    }

    try {
      await Promise.all(tasks);
      show({ variant: "success", title: t("adminPeople.users.edit.updatedToast") });
      onClose();
    } catch (error) {
      show({
        variant: "error",
        title: t("adminPeople.users.edit.error"),
        description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
      });
    }
  }

  return (
    <Modal
      open={user !== null}
      onClose={onClose}
      title={t("adminPeople.users.edit.title")}
      description={user ? (user.email ?? user.display_name ?? undefined) : undefined}
    >
      <form onSubmit={handleSubmit} noValidate aria-label={t("adminPeople.users.edit.title")}>
        <Modal.Body>
          <Input
            label={t("adminPeople.users.form.displayName")}
            value={values.display_name}
            onChange={(e) => setField("display_name", e.target.value)}
            error={errors.display_name && t(errors.display_name)}
            required
          />
          <Input
            label={t("adminPeople.users.form.phone")}
            type="tel"
            dir="ltr"
            autoComplete="off"
            value={values.phone}
            onChange={(e) => setField("phone", e.target.value)}
            error={errors.phone && t(errors.phone)}
          />
          {canChangeRole && user?.roles !== undefined ? (
            <Select
              label={t("adminPeople.users.form.role")}
              options={roleOptions}
              value={values.role}
              onChange={(value) => setField("role", value)}
              required
            />
          ) : null}
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" variant="tertiary" onClick={onClose}>
            {t("adminPeople.common.cancel")}
          </Button>
          <Button type="submit" loading={saving}>
            {t("adminPeople.common.saveChanges")}
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}
