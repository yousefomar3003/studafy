import { cleanup, fireEvent, render, screen } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { FileDropZone, fileMatchesAccept } from "./FileDropZone";

const ACCEPT =
  ".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

afterEach(cleanup);

function file(name: string, type = ""): File {
  return new File(["a,b\n1,2\n"], name, { type });
}

/** A drag event's dataTransfer carrying files, as the browser builds it for a file drag. */
function transfer(files: File[]) {
  return { files, types: ["Files"], dropEffect: "none" };
}

function renderZone(onFile: (file: File) => void, disabled = false) {
  render(
    <FileDropZone accept={ACCEPT} onFile={onFile} disabled={disabled}>
      <label htmlFor="picker">Choose a file</label>
      <input id="picker" type="file" accept={ACCEPT} />
    </FileDropZone>,
  );
  return screen.getByLabelText("Choose a file").closest(".file-drop-zone") as HTMLElement;
}

describe("fileMatchesAccept", () => {
  test("matches by extension, whatever type the operating system reports", () => {
    // Windows reports a .csv as an Excel type; the extension still decides.
    expect(fileMatchesAccept(file("pupils.CSV", "application/vnd.ms-excel"), ACCEPT)).toBe(true);
    expect(fileMatchesAccept(file("pupils.xlsx"), ACCEPT)).toBe(true);
    expect(fileMatchesAccept(file("photo.png", "image/png"), ACCEPT)).toBe(false);
  });

  test("matches by media type and wildcard", () => {
    expect(fileMatchesAccept(file("data", "text/csv"), ACCEPT)).toBe(true);
    expect(fileMatchesAccept(file("notes.txt", "text/plain"), "text/*")).toBe(true);
  });
});

describe("FileDropZone", () => {
  test("keeps the picker and offers dropping as well", () => {
    renderZone(() => undefined);
    expect(screen.getByLabelText("Choose a file")).toBeTruthy();
    expect(screen.getByText("Or drag and drop the file here.")).toBeTruthy();
  });

  test("highlights while a file is dragged over it, and hands the dropped file on", () => {
    const onFile = mock((_file: File) => undefined);
    const zone = renderZone(onFile);
    const dropped = file("teachers.csv", "text/csv");

    fireEvent.dragEnter(zone, { dataTransfer: transfer([dropped]) });
    expect(zone.hasAttribute("data-dragging")).toBe(true);
    expect(screen.getByText("Drop the file to use it.")).toBeTruthy();

    fireEvent.drop(zone, { dataTransfer: transfer([dropped]) });
    expect(zone.hasAttribute("data-dragging")).toBe(false);
    expect(onFile).toHaveBeenCalledTimes(1);
    expect(onFile.mock.calls[0]![0]).toBe(dropped);
  });

  test("refuses a file the import can't read, and says which files it takes", () => {
    const onFile = mock((_file: File) => undefined);
    const zone = renderZone(onFile);

    fireEvent.drop(zone, { dataTransfer: transfer([file("photo.png", "image/png")]) });
    expect(onFile).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(
      "This file can't be imported here. Use a .csv or .xlsx file.",
    );
  });

  test("ignores a drop while disabled", () => {
    const onFile = mock((_file: File) => undefined);
    const zone = renderZone(onFile, true);
    fireEvent.drop(zone, { dataTransfer: transfer([file("teachers.csv", "text/csv")]) });
    expect(onFile).not.toHaveBeenCalled();
  });
});
