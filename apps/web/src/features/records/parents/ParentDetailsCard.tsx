import { PERMISSIONS } from "@studafy/constants";
import { Button, Card } from "@studafy/ui";
import { useState } from "react";
import { Link } from "react-router-dom";

import { usePermissions } from "../../../lib/auth";
import { useFormatters, useTranslation } from "../../../lib/i18n";
import {
  EditFamilyLinkModal,
  UnlinkFamilyLinkDialog,
} from "../../admin/people-links/FamilyLinkActions";
import { EditUserModal } from "../../admin/users/EditUserModal";

import { useParentSummary } from "./queries";

import type { ParentSummary } from "./queries";
import type { FamilyLinkTarget } from "../../admin/people-links/FamilyLinkActions";
import type { EditableUser } from "../../admin/users/EditUserModal";

import "../records.css";

/** A child as "Ali Hassan (Grade 1 – A)", or the name alone when they have no class. */
export function childLabel(child: ParentSummary["children"][number]): string {
  const name = `${child.first_name} ${child.last_name}`.trim();
  return child.class_label ? `${name} (${child.class_label})` : name;
}

/** A parent row as the account the user dialogs edit. */
export function parentAccount(parent: ParentSummary): EditableUser {
  return {
    id: parent.user_id,
    display_name: parent.display_name,
    email: parent.email,
    phone: parent.phone,
  };
}

/**
 * A parent's contact details, Studafy ID and children, above their record. Shown to staff holding
 * `user:read` (admins, principals, finance); `studentLink` turns each child into a link to their
 * page in the caller's portal. Staff who may also edit see "Edit contact" (`user:update`) and, for
 * each child, "Change relationship" (`parent:link`) and "Unlink" (`parent:unlink`) — both find the
 * link's household through the child's guardians, so they also need `student:read`.
 */
export function ParentDetailsCard({
  parentUserId,
  studentLink,
}: {
  parentUserId: string;
  studentLink?: (studentId: string) => string;
}) {
  const { t } = useTranslation();
  const { formatDate } = useFormatters();
  const parent = useParentSummary(parentUserId);
  const permissions = usePermissions();
  const canEditContact = permissions.has(PERMISSIONS.USER_UPDATE);
  const canReadStudents = permissions.has(PERMISSIONS.STUDENT_READ);
  const canLink = canReadStudents && permissions.has(PERMISSIONS.PARENT_LINK);
  const canUnlink = canReadStudents && permissions.has(PERMISSIONS.PARENT_UNLINK);
  const [editingContact, setEditingContact] = useState<EditableUser | null>(null);
  const [editingLink, setEditingLink] = useState<FamilyLinkTarget | null>(null);
  const [unlinking, setUnlinking] = useState<FamilyLinkTarget | null>(null);

  function linkOf(
    summary: ParentSummary,
    child: ParentSummary["children"][number],
  ): FamilyLinkTarget {
    return {
      parentUserId: summary.user_id,
      studentId: child.student_id,
      relationship: child.relationship,
      parentName: summary.display_name ?? summary.email ?? t("records.principal.parentFallback"),
      childName: `${child.first_name} ${child.last_name}`.trim(),
    };
  }

  return (
    <Card as="section" aria-label={t("records.parents.details.title")}>
      <Card.Header>
        <div className="parent-details__header">
          <h2>{t("records.parents.details.title")}</h2>
          {canEditContact && parent.data ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => setEditingContact(parentAccount(parent.data))}
            >
              {t("records.parents.actions.editContact")}
            </Button>
          ) : null}
        </div>
      </Card.Header>
      <Card.Body>
        {parent.isPending ? (
          <p role="status">{t("records.panel.loading")}</p>
        ) : parent.isError ? (
          <p role="alert">{t("records.parents.details.error")}</p>
        ) : (
          <>
            <dl className="parent-details">
              <dt>{t("records.parents.columns.phone")}</dt>
              <dd>{parent.data.phone ? <span dir="ltr">{parent.data.phone}</span> : "—"}</dd>
              <dt>{t("records.parents.columns.email")}</dt>
              <dd>{parent.data.email ?? "—"}</dd>
              <dt>{t("records.parents.columns.memberId")}</dt>
              <dd>
                {parent.data.member_code ? <span dir="ltr">{parent.data.member_code}</span> : "—"}
              </dd>
              <dt>{t("records.parents.columns.status")}</dt>
              <dd>{t(`records.parents.status.${parent.data.status}`)}</dd>
              <dt>{t("records.parents.details.lastSignIn")}</dt>
              <dd>
                {parent.data.last_login_at
                  ? formatDate(new Date(parent.data.last_login_at), { dateStyle: "medium" })
                  : t("records.parents.details.never")}
              </dd>
            </dl>
            <h3>{t("records.parents.columns.children")}</h3>
            {parent.data.children.length === 0 ? (
              <p>{t("records.parents.noChildren")}</p>
            ) : (
              <ul className="parent-details__children">
                {parent.data.children.map((child) => (
                  <li key={child.student_id} className="parent-details__child">
                    <span>
                      {studentLink ? (
                        <Link to={studentLink(child.student_id)}>{childLabel(child)}</Link>
                      ) : (
                        childLabel(child)
                      )}{" "}
                      · {t(`records.parents.relationship.${child.relationship}`)}
                    </span>
                    {canLink ? (
                      <Button
                        type="button"
                        variant="tertiary"
                        aria-label={t("records.parents.actions.changeRelationshipLabel", {
                          name: childLabel(child),
                        })}
                        onClick={() => setEditingLink(linkOf(parent.data, child))}
                      >
                        {t("records.parents.actions.changeRelationship")}
                      </Button>
                    ) : null}
                    {canUnlink ? (
                      <Button
                        type="button"
                        variant="tertiary"
                        aria-label={t("records.parents.actions.unlinkLabel", {
                          name: childLabel(child),
                        })}
                        onClick={() => setUnlinking(linkOf(parent.data, child))}
                      >
                        {t("records.parents.actions.unlink")}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Card.Body>

      <EditUserModal
        user={editingContact}
        onClose={() => setEditingContact(null)}
        canChangeRole={false}
      />
      <EditFamilyLinkModal link={editingLink} onClose={() => setEditingLink(null)} />
      <UnlinkFamilyLinkDialog link={unlinking} onClose={() => setUnlinking(null)} />
    </Card>
  );
}
