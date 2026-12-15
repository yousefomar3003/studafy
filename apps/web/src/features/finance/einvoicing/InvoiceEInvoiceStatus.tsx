import { useFormatters, useTranslation } from "../../../lib/i18n";

import { EInvoiceQr } from "./EInvoiceQr";
import { useInvoiceEInvoice } from "./queries";

import "./einvoicing.css";

import type { EInvoiceStatus } from "./queries";

const TONE: Record<EInvoiceStatus, string> = {
  accepted: "success",
  validated: "info",
  pending: "neutral",
  submitted: "neutral",
  failed: "danger",
};

export function einvoiceStatusTone(status: EInvoiceStatus): string {
  return TONE[status];
}

/**
 * An invoice's government e-invoice, on the invoice page: its status, and once the tax authority
 * accepted it, the QR code it issued, which prints with the invoice. Nothing when the invoice has
 * no e-invoice (e-invoicing off, or the invoice predates it).
 */
export function InvoiceEInvoiceStatus({ erpnextDocname }: { erpnextDocname: string }) {
  const { t } = useTranslation();
  const { formatDate } = useFormatters();
  const query = useInvoiceEInvoice(erpnextDocname);
  const document = query.data;
  if (!document) return null;

  return (
    <section className="einvoice-status" aria-label={t("finance.einvoicing.invoice.title")}>
      <div className="einvoice-status__text">
        <h2>{t("finance.einvoicing.invoice.title")}</h2>
        <p>
          <span className="einvoice-status__pill" data-tone={einvoiceStatusTone(document.status)}>
            {t(`finance.einvoicing.status.${document.status}`)}
          </span>
        </p>
        {document.status === "accepted" && document.accepted_at ? (
          <p className="einvoice-status__detail">
            {t("finance.einvoicing.invoice.acceptedOn", {
              date: formatDate(new Date(document.accepted_at)),
            })}
          </p>
        ) : null}
        {document.government_uuid ? (
          <p className="einvoice-status__detail">
            {t("finance.einvoicing.invoice.governmentUuid")}{" "}
            <bdi dir="ltr">{document.government_uuid}</bdi>
          </p>
        ) : null}
        {document.status === "failed" && document.last_error ? (
          <p className="einvoice-status__detail invoices-detail__no-print" role="note">
            {document.last_error}
          </p>
        ) : null}
      </div>
      {document.status === "accepted" && document.qr_payload ? (
        <EInvoiceQr value={document.qr_payload} label={t("finance.einvoicing.invoice.qr")} />
      ) : null}
    </section>
  );
}
