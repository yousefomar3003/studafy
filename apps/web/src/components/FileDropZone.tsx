import { useRef, useState } from "react";

import { useTranslation } from "../lib/i18n";

import type { DragEvent, ReactNode } from "react";

import "./file-drop-zone.css";

export interface FileDropZoneProps {
  /** The same `accept` list as the file input it wraps: extensions (".csv") and media types. */
  accept: string;
  /** Called with a dropped file that matches `accept`. */
  onFile: (file: File) => void;
  /** While true, a drop is ignored (an upload is already running, or the form isn't ready). */
  disabled?: boolean;
  /** The existing picker: its label and `<input type="file">`, which stay the keyboard path. */
  children: ReactNode;
}

/** Whether `file` matches an `accept` list the way a file input's picker would filter it. */
export function fileMatchesAccept(file: File, accept: string): boolean {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return accept
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .some((entry) => {
      if (entry.startsWith(".")) return name.endsWith(entry);
      if (entry.endsWith("/*")) return type.startsWith(entry.slice(0, -1));
      return type === entry;
    });
}

/** The extensions an `accept` list names, as "a .csv or .xlsx" in the reader's language. */
function acceptedExtensions(accept: string, language: string): string {
  const extensions = accept
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.startsWith("."));
  return new Intl.ListFormat(language, { type: "disjunction" }).format(extensions);
}

function carriesFiles(event: DragEvent<HTMLElement>): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

/**
 * Lets a file be dragged onto an import's file picker as well as chosen with it. It wraps the
 * picker (label and input), which stays as it is: the keyboard and screen-reader path. A drop is
 * checked against the same `accept` list the picker uses, and the first matching file goes to
 * `onFile`, the same handler the input's change calls.
 */
export function FileDropZone({ accept, onFile, disabled = false, children }: FileDropZoneProps) {
  const { t, i18n } = useTranslation();
  const [dragging, setDragging] = useState(false);
  const [rejected, setRejected] = useState(false);
  // dragenter/dragleave fire for every child the pointer crosses; count them to know when it left.
  const depth = useRef(0);

  const onDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    depth.current += 1;
    if (!disabled) setDragging(true);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event)) return;
    // Without this the browser opens the dropped file in the tab instead of handing it to us.
    event.preventDefault();
    event.dataTransfer.dropEffect = disabled ? "none" : "copy";
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event)) return;
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current === 0) setDragging(false);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    depth.current = 0;
    setDragging(false);
    if (disabled) return;
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    if (!fileMatchesAccept(file, accept)) {
      setRejected(true);
      return;
    }
    setRejected(false);
    onFile(file);
  };

  return (
    <div
      className="file-drop-zone"
      data-dragging={dragging || undefined}
      data-disabled={disabled || undefined}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {children}
      <p className="file-drop-zone__hint" aria-hidden="true">
        {dragging ? t("dataTransfer.drop.active") : t("dataTransfer.drop.hint")}
      </p>
      {rejected ? (
        <p role="alert" className="file-drop-zone__error">
          {t("dataTransfer.drop.wrongType", { types: acceptedExtensions(accept, i18n.language) })}
        </p>
      ) : null}
    </div>
  );
}
