import { Button, Modal } from "@studafy/ui";
import { useState } from "react";

import { useTranslation } from "../lib/i18n";

import { useImportCsvFlow } from "./ImportCsvFlow";

import type { ImportSpec } from "../lib/data-transfer";

export interface ImportCsvButtonProps<TRecord> {
  spec: ImportSpec<TRecord>;
  /** Dialog heading, e.g. "Import classes". */
  title: string;
  /** Called once after an import created at least one row — invalidate the list query here. */
  onImported: () => void;
  disabled?: boolean;
}

/**
 * "Import file" button plus its dialog, for a list page that imports in place (classes, users,
 * the timetable, evaluation criteria). The flow itself, shared with the import pages, is
 * `useImportCsvFlow`.
 */
export function ImportCsvButton<TRecord>({
  spec,
  title,
  onImported,
  disabled,
}: ImportCsvButtonProps<TRecord>) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const flow = useImportCsvFlow({ spec, onImported, onLeave: () => setOpen(false) });

  return (
    <>
      <Button variant="secondary" disabled={disabled} onClick={() => setOpen(true)}>
        {t("dataTransfer.import.button")}
      </Button>
      <Modal
        open={open}
        onClose={flow.leave}
        title={title}
        closeOnEsc={!flow.running}
        closeOnOverlayClick={!flow.running}
      >
        <Modal.Body>{flow.body}</Modal.Body>
        <Modal.Footer>{flow.footer}</Modal.Footer>
      </Modal>
    </>
  );
}
