import { ApiError } from "@studafy/api-client";
import { Button, Modal, Select, useToast } from "@studafy/ui";
import { useEffect, useState } from "react";

import { useTranslation } from "../../../lib/i18n";
import { useTeacherContacts } from "../school/queries";

import { useSetHomeroomTeacher } from "./mutations";
import { sectionDisplayName } from "./queries";

import type { Section } from "./queries";

/** The Select's value for "no homeroom teacher". */
const NONE = "";

function apiErrorDescription(error: unknown): string | undefined {
  return error instanceof ApiError ? (error.detail ?? error.title) : undefined;
}

/**
 * Picks a section's homeroom teacher, or clears it. In daily attendance mode the homeroom teacher
 * takes the section's register. Teachers are listed by their teacher profile id, which is what
 * `PUT /api/academics/sections/{sectionId}/homeroom-teacher` takes.
 */
export function HomeroomTeacherModal({
  section,
  onClose,
}: {
  section: Section | null;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { show } = useToast();
  const teachers = useTeacherContacts();
  const save = useSetHomeroomTeacher();
  const [teacherId, setTeacherId] = useState(NONE);

  useEffect(() => {
    if (section) setTeacherId(section.homeroom_teacher_id ?? NONE);
  }, [section]);

  const options = [
    { value: NONE, label: t("principal.sections.homeroomModal.none") },
    ...[...(teachers.data ?? [])]
      .sort((a, b) => a.display_name.localeCompare(b.display_name))
      .map((teacher) => ({ value: teacher.id, label: teacher.display_name })),
  ];

  function handleSave() {
    if (!section) return;
    save.mutate(
      { sectionId: section.id, teacherId: teacherId === NONE ? null : teacherId },
      {
        onSuccess: () => {
          show({ variant: "success", title: t("principal.sections.homeroomModal.saved") });
          onClose();
        },
        onError: (error) =>
          show({
            variant: "error",
            title: t("principal.sections.homeroomModal.saveFailed"),
            description: apiErrorDescription(error),
          }),
      },
    );
  }

  return (
    <Modal
      open={section !== null}
      onClose={onClose}
      title={t("principal.sections.homeroomModal.title")}
      description={
        section
          ? t("principal.sections.homeroomModal.description", {
              section: sectionDisplayName(section, t, i18n.language),
            })
          : undefined
      }
    >
      <Modal.Body>
        <div className="sections-form">
          <Select
            label={t("principal.sections.homeroomModal.teacher")}
            options={options}
            value={teacherId}
            onChange={setTeacherId}
            disabled={teachers.isPending}
            error={teachers.isError ? t("principal.sections.homeroomModal.loadError") : undefined}
          />
        </div>
      </Modal.Body>
      <Modal.Footer>
        <Button type="button" variant="tertiary" onClick={onClose}>
          {t("principal.common.cancel")}
        </Button>
        <Button type="button" loading={save.isPending} onClick={handleSave}>
          {t("principal.sections.homeroomModal.save")}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
