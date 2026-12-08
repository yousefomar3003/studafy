import { ApiError } from "@studafy/api-client";
import { Button, Input, Modal, useToast } from "@studafy/ui";
import { useEffect, useState } from "react";

import { useTranslation } from "../../../lib/i18n";

import { useCreateTeacher } from "./mutations";

import type { TeacherContact } from "../../admin/timetable/queries";
import type { TFunction } from "i18next";

import "../sections/sections.css";

/** Mirrors `createTeacherBodySchema` (apps/api/src/modules/users/schemas.ts). */
const MAX_NAME_LENGTH = 200;
const MAX_EMPLOYEE_NUMBER_LENGTH = 100;
const MAX_EMAIL_LENGTH = 320;

export interface AddTeacherModalProps {
  open: boolean;
  onClose: () => void;
  /** Called with the new teacher once they exist, so the opener can select them. */
  onCreated: (teacher: TeacherContact) => void;
}

function saveErrorDescription(error: unknown, t: TFunction): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  if (error.status === 409) return t("principal.classes.teacherModal.duplicate");
  return error.detail ?? error.title;
}

/**
 * Adds a teacher from the class form, so a class can get its lead teacher without leaving for the
 * Teachers page: a name and an employee number (their member ID), a phone and email if known. The
 * teacher is created active, with a linked account and the INSTRUCTOR role; they sign in once the
 * school gives them their login slip. Only for people with teacher:create (the opener checks).
 */
export function AddTeacherModal({ open, onClose, onCreated }: AddTeacherModalProps) {
  const { t } = useTranslation();
  const { show } = useToast();
  const createTeacher = useCreateTeacher();
  const [name, setName] = useState("");
  const [employeeNumber, setEmployeeNumber] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");

  useEffect(() => {
    if (!open) return;
    setName("");
    setEmployeeNumber("");
    setPhone("");
    setEmail("");
  }, [open]);

  const canSubmit = name.trim() !== "" && employeeNumber.trim() !== "";

  async function handleSubmit() {
    if (!canSubmit) return;
    try {
      const teacher = await createTeacher.mutateAsync({
        display_name: name.trim(),
        employee_number: employeeNumber.trim(),
        employment_status: "active",
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...(email.trim() ? { email: email.trim() } : {}),
      });
      show({ variant: "success", title: t("principal.classes.teacherModal.created") });
      onCreated(teacher);
      onClose();
    } catch (error) {
      show({
        variant: "error",
        title: t("principal.classes.teacherModal.saveFailed"),
        description: saveErrorDescription(error, t),
      });
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("principal.classes.teacherModal.title")}
      description={t("principal.classes.teacherModal.description")}
    >
      <Modal.Body>
        <div className="sections-form">
          <Input
            label={t("principal.classes.teacherModal.name")}
            value={name}
            required
            maxLength={MAX_NAME_LENGTH}
            onChange={(event) => setName(event.target.value)}
          />
          <Input
            label={t("principal.classes.teacherModal.employeeNumber")}
            value={employeeNumber}
            required
            maxLength={MAX_EMPLOYEE_NUMBER_LENGTH}
            placeholder={t("principal.classes.teacherModal.employeeNumberPlaceholder")}
            helperText={t("principal.classes.teacherModal.employeeNumberHelp")}
            onChange={(event) => setEmployeeNumber(event.target.value)}
          />
          <Input
            label={t("principal.classes.teacherModal.phone")}
            type="tel"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
          />
          <Input
            label={t("principal.classes.teacherModal.email")}
            type="email"
            value={email}
            maxLength={MAX_EMAIL_LENGTH}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
      </Modal.Body>
      <Modal.Footer>
        <Button type="button" variant="tertiary" onClick={onClose}>
          {t("principal.common.cancel")}
        </Button>
        <Button
          type="button"
          loading={createTeacher.isPending}
          disabled={!canSubmit}
          onClick={() => void handleSubmit()}
        >
          {t("principal.classes.teacherModal.add")}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
