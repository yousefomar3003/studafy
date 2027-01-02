import { ApiError } from "@studafy/api-client";
import { Button, Input, Modal, useToast } from "@studafy/ui";
import { useEffect, useState } from "react";

import { useTranslation } from "../../../lib/i18n";
import { useUpdateCourse, useUpdateSubject } from "../catalog/mutations";
import { sameName, subjectCode } from "../catalog/subject-codes";
import { useCourses, useSubjects } from "../school/queries";

import { useCreateCourse, useCreateSubject } from "./mutations";

import type { Course } from "../school/queries";
import type { FormEvent } from "react";

import "../sections/sections.css";

/** Mirrors the catalog body schemas. */
const MAX_NAME_LENGTH = 200;

export interface AddSubjectModalProps {
  open: boolean;
  onClose: () => void;
  /** Called with the subject's course once it exists, so the opener can select it. */
  onCreated?: (course: Course) => void;
}

/**
 * Adds a subject the admin types ("Math"). Classes are built from courses, so the subject gets one
 * course of the same name; both codes are made from the name.
 *
 * A subject of that name that was removed (archived) comes back instead of being added twice, and
 * one with no course gets its course. That also makes a retry safe when the subject was created but
 * its course was not.
 */
export function AddSubjectModal({ open, onClose, onCreated }: AddSubjectModalProps) {
  const { t } = useTranslation();
  const { show } = useToast();
  const subjects = useSubjects(open);
  const courses = useCourses(open);
  const createSubject = useCreateSubject();
  const createCourse = useCreateCourse();
  const updateSubject = useUpdateSubject();
  const updateCourse = useUpdateCourse();
  const [name, setName] = useState("");
  const [nameAr, setNameAr] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName("");
    setNameAr("");
  }, [open]);

  const trimmed = name.trim();
  const existing = (subjects.data ?? []).find(
    (subject) =>
      sameName(subject.name, trimmed) ||
      (subject.name_ar ? sameName(subject.name_ar, trimmed) : false),
  );
  const existingCourses = (courses.data ?? []).filter(
    (course) => course.subject_id === existing?.id,
  );
  const alreadyListed =
    !saving &&
    existing?.status === "active" &&
    existingCourses.some((course) => course.status === "active");
  const ready = subjects.isSuccess && courses.isSuccess;
  const canSubmit = ready && trimmed !== "" && !alreadyListed && !saving;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    const arabic = nameAr.trim() ? { name_ar: nameAr.trim() } : {};
    setSaving(true);
    try {
      let subjectId = existing?.id;
      if (!existing) {
        const taken = (subjects.data ?? []).map((subject) => subject.code);
        const subject = await createSubject.mutateAsync({
          code: subjectCode(trimmed, taken),
          name: trimmed,
          ...arabic,
          status: "active",
        });
        subjectId = subject.id;
      } else if (existing.status !== "active" || nameAr.trim()) {
        await updateSubject.mutateAsync({
          subjectId: existing.id,
          body: { ...arabic, status: "active" },
        });
      }

      const own =
        existingCourses.find((course) => course.status === "active") ??
        existingCourses.find((course) => sameName(course.name, existing?.name ?? "")) ??
        existingCourses[0];
      let course: Course;
      if (!own) {
        const taken = (courses.data ?? []).map((item) => item.code);
        const courseName = existing?.name ?? trimmed;
        const courseNameAr = nameAr.trim() || existing?.name_ar;
        course = await createCourse.mutateAsync({
          subjectId: subjectId!,
          body: {
            // The body schema repeats the parent subject; the server takes it from the path.
            subject_id: subjectId!,
            code: subjectCode(courseName, taken),
            name: courseName,
            ...(courseNameAr ? { name_ar: courseNameAr } : {}),
            status: "active",
            credit_hours: 1,
          },
        });
      } else if (own.status === "active") {
        course = own;
      } else {
        course = (await updateCourse.mutateAsync({
          courseId: own.id,
          body: { status: "active" },
        })) as Course;
      }
      show({ variant: "success", title: t("principal.classes.subjectModal.created") });
      onCreated?.(course);
      onClose();
    } catch (error) {
      show({
        variant: "error",
        title: t("principal.classes.subjectModal.saveFailed"),
        description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t("principal.classes.subjectModal.title")}>
      <form onSubmit={(event) => void handleSubmit(event)}>
        <Modal.Body>
          <div className="sections-form">
            <Input
              label={t("principal.classes.subjectModal.name")}
              value={name}
              required
              maxLength={MAX_NAME_LENGTH}
              placeholder={t("principal.classes.subjectModal.namePlaceholder")}
              error={alreadyListed ? t("principal.classes.subjectModal.exists") : undefined}
              onChange={(event) => setName(event.target.value)}
            />
            <Input
              label={t("principal.classes.subjectModal.nameAr")}
              helperText={t("principal.classes.subjectModal.nameArHelper")}
              value={nameAr}
              maxLength={MAX_NAME_LENGTH}
              dir="rtl"
              lang="ar"
              onChange={(event) => setNameAr(event.target.value)}
            />
          </div>
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" variant="tertiary" onClick={onClose}>
            {t("principal.common.cancel")}
          </Button>
          <Button type="submit" loading={saving} disabled={!canSubmit}>
            {t("principal.classes.subjectModal.add")}
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}
