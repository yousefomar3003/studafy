import { act, fireEvent, render, screen } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { useState } from "react";

import { DATE_FILTER_SETTLE_MS, DateFilterInput, isCompleteDate } from "./date-filter-input";

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, DATE_FILTER_SETTLE_MS + 50)));

/** What the browser reports while someone types the year of 2026-05-01, one digit at a time. */
const TYPED_YEAR = ["0002-05-01", "0020-05-01", "0202-05-01", "2026-05-01"];

function Harness({ initial = "", onCommit }: { initial?: string; onCommit: (v: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <DateFilterInput
        label="From"
        value={value}
        onCommit={(next) => {
          onCommit(next);
          setValue(next);
        }}
      />
      <button type="button" onClick={() => setValue("")}>
        Reset
      </button>
    </>
  );
}

describe("isCompleteDate", () => {
  test("accepts a full date and rejects a part-typed year or nothing", () => {
    expect(isCompleteDate("2026-05-01")).toBe(true);
    expect(isCompleteDate("0202-05-01")).toBe(false);
    expect(isCompleteDate("")).toBe(false);
  });
});

describe("DateFilterInput", () => {
  const onCommit = mock();
  afterEach(() => onCommit.mockClear());

  test("typing a date commits it once, after it settles", async () => {
    render(<Harness onCommit={onCommit} />);
    const input = screen.getByLabelText("From") as HTMLInputElement;

    for (const value of TYPED_YEAR) fireEvent.change(input, { target: { value } });
    expect(input.value).toBe("2026-05-01");
    expect(onCommit).not.toHaveBeenCalled();

    await settle();
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith("2026-05-01");
  });

  test("leaving the field commits a complete date at once", () => {
    render(<Harness onCommit={onCommit} />);
    const input = screen.getByLabelText("From");

    fireEvent.change(input, { target: { value: "2026-05-01" } });
    fireEvent.blur(input);

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith("2026-05-01");
  });

  test("leaving the field with a part-typed date commits nothing", async () => {
    render(<Harness onCommit={onCommit} />);
    const input = screen.getByLabelText("From");

    fireEvent.change(input, { target: { value: "0202-05-01" } });
    fireEvent.blur(input);
    await settle();

    expect(onCommit).not.toHaveBeenCalled();
  });

  test("clearing the field commits an empty value at once", () => {
    render(<Harness initial="2026-05-01" onCommit={onCommit} />);

    fireEvent.change(screen.getByLabelText("From"), { target: { value: "" } });

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith("");
  });

  test("shows a value the owner resets, dropping what was being typed", async () => {
    render(<Harness initial="2026-05-01" onCommit={onCommit} />);
    const input = screen.getByLabelText("From") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "2026-06-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await settle();

    expect(input.value).toBe("");
    expect(onCommit).not.toHaveBeenCalled();
  });
});
