import { ApiError } from "@studafy/api-client";
import { Button, Modal, Select, useToast } from "@studafy/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { api } from "../../../lib/api";
import { useTranslation } from "../../../lib/i18n";

import { SearchList, useRelationshipOptions } from "./LinkPickers";
import { familySearchQueryKey, invalidateLinkViews, searchFamilies } from "./queries";

import type { Family } from "./queries";
import type { GuardianRelationship } from "../students/schema";
import type { components } from "@studafy/api-client";
import type { QueryClient } from "@tanstack/react-query";

/**
 * One parent–child link, as the screens that edit it know it. `familyId` is the household the link
 * belongs to; screens whose data does not carry it (the parent directory) leave it out and it is
 * looked up from the student's guardians when the change is saved.
 */
export interface FamilyLinkTarget {
  familyId?: string;
  parentUserId: string;
  studentId: string;
  relationship: GuardianRelationship;
  parentName: string;
  childName: string;
}

function errorDescription(error: unknown): string | undefined {
  return error instanceof ApiError ? (error.detail ?? error.title) : undefined;
}

/** The household a link belongs to, from `GET /api/students/{studentId}/guardians`. */
async function resolveFamilyId(link: FamilyLinkTarget): Promise<string> {
  if (link.familyId) return link.familyId;
  const { data } = await api.GET("/api/students/{studentId}/guardians", {
    params: { path: { studentId: link.studentId } },
  });
  // The generated readonly-array typing gap noted in `../students/queries.ts`.
  const guardians = (data ?? []) as components["schemas"]["Guardian"][];
  const match = guardians.find((guardian) => guardian.parent_user_id === link.parentUserId);
  if (!match) throw new Error("This parent is no longer linked to this student.");
  return match.family_id;
}

/** Every view a link change shows up on: unlinked lists, households, parents, student guardians. */
function invalidateAfterLinkChange(queryClient: QueryClient): void {
  invalidateLinkViews(queryClient);
  void queryClient.invalidateQueries({ queryKey: ["parents"] });
  void queryClient.invalidateQueries({ queryKey: ["students", "detail"] });
}

export interface UpdateFamilyLinkVariables {
  link: FamilyLinkTarget;
  relationship?: GuardianRelationship;
  targetFamilyId?: string;
}

/** `PATCH /api/families/{familyId}/links/{parentUserId}/{studentId}` (`parent:link`). */
export function useUpdateFamilyLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ link, relationship, targetFamilyId }: UpdateFamilyLinkVariables) => {
      const familyId = await resolveFamilyId(link);
      await api.PATCH("/api/families/{familyId}/links/{parentUserId}/{studentId}", {
        params: {
          path: { familyId, parentUserId: link.parentUserId, studentId: link.studentId },
        },
        body: {
          ...(relationship ? { relationship } : {}),
          ...(targetFamilyId ? { target_family_id: targetFamilyId } : {}),
        },
      });
    },
    onSettled: () => invalidateAfterLinkChange(queryClient),
  });
}

/** `DELETE /api/families/{familyId}/links/{parentUserId}/{studentId}` (`parent:unlink`). */
export function useDeleteFamilyLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (link: FamilyLinkTarget) => {
      const familyId = await resolveFamilyId(link);
      await api.DELETE("/api/families/{familyId}/links/{parentUserId}/{studentId}", {
        params: {
          path: { familyId, parentUserId: link.parentUserId, studentId: link.studentId },
        },
      });
    },
    onSettled: () => invalidateAfterLinkChange(queryClient),
  });
}

export interface EditFamilyLinkModalProps {
  link: FamilyLinkTarget | null;
  onClose: () => void;
  /** Offers moving the link to another household as well. */
  allowMove?: boolean;
}

/** Changes a link's relationship and, with `allowMove`, the household it belongs to. */
export function EditFamilyLinkModal({
  link,
  onClose,
  allowMove = false,
}: EditFamilyLinkModalProps) {
  const { t } = useTranslation();
  const { show } = useToast();
  const update = useUpdateFamilyLink();
  const relationshipOptions = useRelationshipOptions();
  const [relationship, setRelationship] = useState<GuardianRelationship>("guardian");
  const [target, setTarget] = useState<Family | null>(null);

  useEffect(() => {
    if (link) {
      setRelationship(link.relationship);
      setTarget(null);
    }
  }, [link]);

  function handleSave() {
    if (!link) return;
    const relationshipChanged = relationship !== link.relationship;
    if (!relationshipChanged && !target) {
      onClose();
      return;
    }
    update.mutate(
      {
        link,
        ...(relationshipChanged ? { relationship } : {}),
        ...(target ? { targetFamilyId: target.id } : {}),
      },
      {
        onSuccess: () => {
          show({ variant: "success", title: t("adminPeople.familyLinkActions.savedToast") });
          onClose();
        },
        onError: (error) =>
          show({
            variant: "error",
            title: t("adminPeople.familyLinkActions.saveError"),
            description: errorDescription(error),
          }),
      },
    );
  }

  return (
    <Modal
      open={link !== null}
      onClose={onClose}
      title={t("adminPeople.familyLinkActions.editTitle")}
      description={
        link
          ? t("adminPeople.familyLinkActions.linkDescription", {
              parent: link.parentName,
              child: link.childName,
            })
          : undefined
      }
    >
      <Modal.Body>
        <Select
          label={t("adminPeople.familyLinkActions.relationship")}
          options={relationshipOptions}
          value={relationship}
          onChange={setRelationship}
        />
        {allowMove ? (
          <>
            <p>
              {target
                ? t("adminPeople.familyLinkActions.moveTo", { family: target.display_name })
                : t("adminPeople.familyLinkActions.moveHint")}
            </p>
            {target ? (
              <Button type="button" variant="tertiary" onClick={() => setTarget(null)}>
                {t("adminPeople.familyLinkActions.keepHousehold")}
              </Button>
            ) : (
              <SearchList<Family>
                label={t("adminPeople.links.guardians.searchFamilies")}
                placeholder={t("adminPeople.links.guardians.searchFamiliesPlaceholder")}
                noMatches={t("adminPeople.links.guardians.noFamilies")}
                queryKeyFor={familySearchQueryKey}
                search={searchFamilies}
                exclude={(family) => family.id === link?.familyId}
                getKey={(family) => family.id}
                renderItem={(family) => family.display_name}
                onPick={setTarget}
              />
            )}
          </>
        ) : null}
      </Modal.Body>
      <Modal.Footer>
        <Button type="button" variant="tertiary" onClick={onClose}>
          {t("adminPeople.common.cancel")}
        </Button>
        <Button type="button" loading={update.isPending} onClick={handleSave}>
          {t("adminPeople.common.saveChanges")}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}

export interface UnlinkFamilyLinkDialogProps {
  link: FamilyLinkTarget | null;
  onClose: () => void;
}

/** Confirms before removing a parent from a child. Re-linking afterward is a fresh link. */
export function UnlinkFamilyLinkDialog({ link, onClose }: UnlinkFamilyLinkDialogProps) {
  const { t } = useTranslation();
  const { show } = useToast();
  const remove = useDeleteFamilyLink();

  function handleConfirm() {
    if (!link) return;
    remove.mutate(link, {
      onSuccess: () => {
        show({
          variant: "success",
          title: t("adminPeople.familyLinkActions.unlinkedToast", {
            parent: link.parentName,
            child: link.childName,
          }),
        });
        onClose();
      },
      onError: (error) =>
        show({
          variant: "error",
          title: t("adminPeople.familyLinkActions.unlinkError"),
          description: errorDescription(error),
        }),
    });
  }

  return (
    <Modal
      open={link !== null}
      onClose={onClose}
      title={t("adminPeople.familyLinkActions.unlinkTitle")}
      description={
        link
          ? t("adminPeople.familyLinkActions.linkDescription", {
              parent: link.parentName,
              child: link.childName,
            })
          : undefined
      }
    >
      <Modal.Body>
        <p>{t("adminPeople.familyLinkActions.unlinkBody")}</p>
      </Modal.Body>
      <Modal.Footer>
        <Button type="button" variant="tertiary" onClick={onClose}>
          {t("adminPeople.common.cancel")}
        </Button>
        <Button type="button" loading={remove.isPending} onClick={handleConfirm}>
          {t("adminPeople.familyLinkActions.unlinkConfirm")}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
