import { Button, Checkbox, Modal, Table, useToast } from "@studafy/ui";
import { useState } from "react";

import { apiErrorDescription } from "../../../lib/api-error";
import { useFormatters, useLocalizedName, useTranslation } from "../../../lib/i18n";
import { AddSubjectModal } from "../classes/AddSubjectModal";
import { useCourses, useSubjects } from "../school/queries";

import { CatalogItemModal } from "./CatalogItemModal";
import { useDeleteCourse, useDeleteSubject } from "./mutations";
import { ownCourse } from "./subject-codes";

import type { CatalogItem } from "./CatalogItemModal";

import "../school/principal-school.css";
import "../sections/sections.css";
import "../years/years.css";
import "./catalog.css";

const COLUMN_COUNT = 5;

/**
 * Subjects & courses (`/portal/principal/catalog`), gated on `timetable:manage`: the school's
 * course catalog, every subject with the courses under it. Classes are built from these courses on
 * the Classes page. A subject whose only course carries its own name is one row: that is how a typed
 * subject is added. A subject or course can be renamed, recoded and given a status; removing one
 * that is still used (by classes, or by a grade's grading) archives it instead, so no class or grade
 * loses what it was taught under. Archived rows are hidden until asked for.
 */
export default function SubjectsCoursesPage() {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const localName = useLocalizedName();
  const { show } = useToast();
  const subjects = useSubjects();
  const courses = useCourses();
  const deleteSubject = useDeleteSubject();
  const deleteCourse = useDeleteCourse();
  const [editing, setEditing] = useState<CatalogItem | null>(null);
  const [removing, setRemoving] = useState<CatalogItem | null>(null);
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const coursesBySubject = new Map<string, NonNullable<typeof courses.data>>();
  for (const course of courses.data ?? []) {
    const list = coursesBySubject.get(course.subject_id) ?? [];
    list.push(course);
    coursesBySubject.set(course.subject_id, list);
  }
  const allSubjects = [...(subjects.data ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  // An archived subject with a course still in use stays listed: the course is still offered.
  const isArchived = (subject: (typeof allSubjects)[number]) =>
    subject.status === "archived" &&
    (coursesBySubject.get(subject.id) ?? []).every((course) => course.status === "archived");
  const hasArchived =
    allSubjects.some(isArchived) ||
    (courses.data ?? []).some((course) => course.status === "archived");
  const subjectList = showArchived
    ? allSubjects
    : allSubjects.filter((subject) => !isArchived(subject));

  // An archived subject that still has courses is as far as removing goes: the API would only
  // archive it again. Its dialog says so instead of offering Remove.
  const removeBlocked =
    removing?.kind === "subject" &&
    !removing.course &&
    removing.item.status === "archived" &&
    (coursesBySubject.get(removing.item.id)?.length ?? 0) > 0;

  function confirmRemove() {
    if (!removing) return;
    const onSuccess = () => {
      show({ variant: "success", title: t("principal.catalog.remove.done") });
      setRemoving(null);
    };
    const onError = (error: unknown) => {
      show({
        variant: "error",
        title: t("principal.catalog.remove.failed"),
        description: apiErrorDescription(error, t),
      });
      setRemoving(null);
    };
    if (removing.kind === "subject") {
      const { item, course } = removing;
      const removeSubject = () => deleteSubject.mutate(item.id, { onSuccess, onError });
      // The course it was added with goes first: a subject that still has one is only archived.
      if (course) deleteCourse.mutate(course.id, { onSuccess: removeSubject, onError });
      else removeSubject();
    } else {
      deleteCourse.mutate(removing.item.id, { onSuccess, onError });
    }
  }

  const itemName = (target: CatalogItem) => localName(target.item.name, target.item.name_ar);

  const rowActions = (target: CatalogItem) => (
    <div className="sections-page__row-actions">
      <Button
        type="button"
        variant="tertiary"
        aria-label={t("principal.catalog.editLabel", { name: itemName(target) })}
        onClick={() => setEditing(target)}
      >
        {t("principal.catalog.edit")}
      </Button>
      <Button
        type="button"
        variant="tertiary"
        aria-label={t("principal.catalog.removeLabel", { name: itemName(target) })}
        onClick={() => setRemoving(target)}
      >
        {t("principal.catalog.remove.action")}
      </Button>
    </div>
  );

  const loading = subjects.isPending || courses.isPending;

  return (
    <>
      <div className="principal-school__header">
        <h1>{t("principal.catalog.title")}</h1>
        <Button type="button" onClick={() => setAdding(true)}>
          {t("principal.catalog.addSubject")}
        </Button>
      </div>
      <p>{t("principal.catalog.description")}</p>
      {hasArchived ? (
        <Checkbox
          label={t("principal.catalog.showArchived")}
          checked={showArchived}
          onChange={(event) => setShowArchived(event.target.checked)}
        />
      ) : null}

      <Table caption={t("principal.catalog.caption")} hideCaption>
        <Table.Header>
          <Table.Row>
            <Table.HeaderCell>{t("principal.catalog.columns.name")}</Table.HeaderCell>
            <Table.HeaderCell>{t("principal.catalog.columns.code")}</Table.HeaderCell>
            <Table.HeaderCell>{t("principal.catalog.columns.credits")}</Table.HeaderCell>
            <Table.HeaderCell>{t("principal.catalog.columns.status")}</Table.HeaderCell>
            <Table.HeaderCell>{t("principal.catalog.columns.actions")}</Table.HeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body
          columnCount={COLUMN_COUNT}
          loading={loading}
          empty={
            subjects.isError || courses.isError
              ? t("principal.catalog.error")
              : t("principal.catalog.empty")
          }
        >
          {subjectList.flatMap((subject) => {
            const all = coursesBySubject.get(subject.id) ?? [];
            const own = ownCourse(subject, all);
            const listed = own
              ? []
              : all.filter((course) => showArchived || course.status !== "archived");
            return [
              <Table.Row key={subject.id}>
                <Table.Cell>
                  <strong>{localName(subject.name, subject.name_ar)}</strong>
                </Table.Cell>
                <Table.Cell>{subject.code}</Table.Cell>
                <Table.Cell>
                  {own
                    ? formatNumber(own.credit_hours)
                    : t("principal.catalog.courseCount", { count: listed.length })}
                </Table.Cell>
                <Table.Cell>
                  <span className="years-page__status" data-status={subject.status}>
                    {t(`principal.catalog.status.${subject.status}`)}
                  </span>
                </Table.Cell>
                <Table.Cell>
                  {rowActions({ kind: "subject", item: subject, course: own })}
                </Table.Cell>
              </Table.Row>,
              ...listed
                .sort((a, b) => a.code.localeCompare(b.code))
                .map((course) => (
                  <Table.Row key={course.id}>
                    <Table.Cell>
                      <span className="catalog-page__course">
                        {localName(course.name, course.name_ar)}
                      </span>
                    </Table.Cell>
                    <Table.Cell>{course.code}</Table.Cell>
                    <Table.Cell>{formatNumber(course.credit_hours)}</Table.Cell>
                    <Table.Cell>
                      <span className="years-page__status" data-status={course.status}>
                        {t(`principal.catalog.status.${course.status}`)}
                      </span>
                    </Table.Cell>
                    <Table.Cell>{rowActions({ kind: "course", item: course })}</Table.Cell>
                  </Table.Row>
                )),
            ];
          })}
        </Table.Body>
      </Table>

      <CatalogItemModal target={editing} onClose={() => setEditing(null)} />
      <AddSubjectModal open={adding} onClose={() => setAdding(false)} />

      <Modal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={t("principal.catalog.remove.title", { name: removing ? itemName(removing) : "" })}
      >
        <Modal.Body>
          <p>
            {removeBlocked
              ? t("principal.catalog.remove.blockedSubject", {
                  name: removing ? itemName(removing) : "",
                })
              : removing?.kind === "subject"
                ? t("principal.catalog.remove.subjectBody")
                : t("principal.catalog.remove.courseBody")}
          </p>
        </Modal.Body>
        <Modal.Footer>
          {removeBlocked ? (
            <Button type="button" onClick={() => setRemoving(null)}>
              {t("principal.catalog.remove.close")}
            </Button>
          ) : (
            <>
              <Button type="button" variant="tertiary" onClick={() => setRemoving(null)}>
                {t("principal.common.cancel")}
              </Button>
              <Button
                type="button"
                loading={deleteSubject.isPending || deleteCourse.isPending}
                onClick={confirmRemove}
              >
                {t("principal.catalog.remove.action")}
              </Button>
            </>
          )}
        </Modal.Footer>
      </Modal>
    </>
  );
}
