import { useEffect, useRef, useState } from "react";

import { Input } from "./input";

import type { InputProps } from "./input";
import type { ChangeEvent, FocusEvent } from "react";

/** How long a complete date must sit unchanged before the list reloads for it. */
export const DATE_FILTER_SETTLE_MS = 400;

/**
 * A date the list can filter by: `yyyy-mm-dd` with a four-digit year that does not start with 0.
 * While someone types a year, the browser already reports a full date for every digit
 * (`0002-…`, `0020-…`, `0202-…`, `2026-…`); the leading-zero rule skips those part-typed years.
 */
export function isCompleteDate(value: string): boolean {
  return /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value);
}

export interface DateFilterInputProps extends Omit<InputProps, "type" | "value" | "onChange"> {
  /** The date the list is filtered by now (`""` for none). */
  value: string;
  /** Called with a complete date once it has settled, on blur, or with `""` when cleared. */
  onCommit: (value: string) => void;
}

/**
 * A date filter field for lists. It keeps what is being typed to itself and tells the page only
 * when the date is worth a reload: a complete date that has settled for `DATE_FILTER_SETTLE_MS`,
 * the field losing focus, or the field being cleared (at once). A half-typed date never reaches
 * the page, so the list does not reload on every digit.
 */
export function DateFilterInput({ value, onCommit, onBlur, ...rest }: DateFilterInputProps) {
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  // The page can change the value too (a "clear filters" button); show that instead of the draft.
  if (value !== shown) {
    setShown(value);
    setDraft(value);
  }

  const onCommitRef = useRef(onCommit);
  useEffect(() => {
    onCommitRef.current = onCommit;
  });

  useEffect(() => {
    if (draft === value || !isCompleteDate(draft)) return;
    const handle = setTimeout(() => onCommitRef.current(draft), DATE_FILTER_SETTLE_MS);
    return () => clearTimeout(handle);
  }, [draft, value]);

  // The browser reports `""` both for an empty field and for a half-filled one; only the
  // half-filled one is `badInput`, and that must not clear the filter.
  const isCleared = (input: HTMLInputElement) => input.value === "" && !input.validity.badInput;

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.target.value;
    setDraft(next);
    if (isCleared(event.target) && value !== "") onCommit("");
  };

  const handleBlur = (event: FocusEvent<HTMLInputElement>) => {
    const committable = isCompleteDate(draft) || isCleared(event.target);
    if (committable && draft !== value) onCommit(draft);
    onBlur?.(event);
  };

  return <Input {...rest} type="date" value={draft} onChange={handleChange} onBlur={handleBlur} />;
}
