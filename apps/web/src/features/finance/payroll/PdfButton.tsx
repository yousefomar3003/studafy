import { Button, useToast } from "@studafy/ui";
import { useState } from "react";

import { useLocale, useTranslation } from "../../../lib/i18n";

import type { ButtonVariant } from "@studafy/ui";

interface PdfButtonProps {
  /** Fetches the PDF in the given language (the API needs the bearer token, so no plain link). */
  fetchPdf: (locale: string) => Promise<Blob>;
  label: string;
  variant?: ButtonVariant;
  disabled?: boolean;
}

/** Opens a payslip PDF in a new tab, in the app's language, the way `ReceiptButton` does. */
export function PdfButton({ fetchPdf, label, variant = "secondary", disabled }: PdfButtonProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { show } = useToast();
  const [opening, setOpening] = useState(false);

  async function open() {
    // Opened inside the click so popup blockers allow it; the PDF loads into it when it arrives.
    const tab = window.open("", "_blank");
    setOpening(true);
    try {
      const url = URL.createObjectURL(await fetchPdf(locale));
      if (tab) tab.location.href = url;
      else window.location.assign(url);
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      tab?.close();
      show({ variant: "error", title: t("payroll.payslips.openError") });
    } finally {
      setOpening(false);
    }
  }

  return (
    <Button
      type="button"
      variant={variant}
      loading={opening}
      disabled={disabled}
      onClick={() => void open()}
    >
      {label}
    </Button>
  );
}
