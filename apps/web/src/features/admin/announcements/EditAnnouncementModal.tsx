import { ApiError } from "@studafy/api-client";
import { Button, Modal, useToast } from "@studafy/ui";

import { useTranslation } from "../../../lib/i18n";

import { AnnouncementForm } from "./ComposeAnnouncementForm";
import { useUpdateAnnouncement } from "./mutations";
import { toComposeValues } from "./schema";

import type { Announcement } from "./queries";

export interface EditAnnouncementModalProps {
  /** The scheduled announcement being edited; null closes the dialog. */
  announcement: Announcement | null;
  onClose: () => void;
  onSaved: (announcement: Announcement) => void;
}

/**
 * Edits a scheduled announcement with the compose form. Clearing "Publish at" (or leaving a time
 * that has already passed) publishes it on save, as compose does. If the sweep published it while
 * the dialog was open the API answers 409, shown as the error toast.
 */
export function EditAnnouncementModal({
  announcement,
  onClose,
  onSaved,
}: EditAnnouncementModalProps) {
  const { t } = useTranslation();
  const { show } = useToast();
  const updateAnnouncement = useUpdateAnnouncement();

  return (
    <Modal
      open={announcement !== null}
      onClose={onClose}
      title={t("adminSchool.announcements.edit.title")}
      size="wide"
    >
      <Modal.Body>
        {announcement ? (
          <AnnouncementForm
            // Re-mount per announcement so the form starts from that row's values.
            key={announcement.id}
            ariaLabel={t("adminSchool.announcements.edit.title")}
            initialValues={toComposeValues(announcement)}
            pending={updateAnnouncement.isPending}
            submitLabel={(later) =>
              later
                ? t("adminSchool.announcements.edit.save")
                : t("adminSchool.announcements.edit.saveAndPublish")
            }
            secondaryAction={
              <Button type="button" variant="tertiary" onClick={onClose}>
                {t("adminSchool.announcements.edit.close")}
              </Button>
            }
            onSubmit={(body) =>
              updateAnnouncement.mutate(
                { id: announcement.id, body },
                {
                  onSuccess: (updated) => {
                    show({
                      variant: "success",
                      title:
                        updated.status === "published"
                          ? t("adminSchool.announcements.compose.published")
                          : t("adminSchool.announcements.edit.saved"),
                    });
                    onSaved(updated);
                  },
                  onError: (error) => {
                    show({
                      variant: "error",
                      title: t("adminSchool.announcements.edit.failed"),
                      description:
                        error instanceof ApiError ? (error.detail ?? error.title) : undefined,
                    });
                  },
                },
              )
            }
          />
        ) : null}
      </Modal.Body>
    </Modal>
  );
}
