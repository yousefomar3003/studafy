import { useMemo } from "react";
import { encode } from "uqr";

export interface EInvoiceQrProps {
  /** The QR payload the tax authority returned with the accepted invoice. */
  value: string;
  /** Accessible name. */
  label: string;
  size?: number;
}

/**
 * The tax authority's QR code for an accepted e-invoice, drawn as SVG from its payload so it prints
 * sharp. The same encoding (error correction M, a 2-module quiet zone) as the receipt PDF.
 */
export function EInvoiceQr({ value, label, size = 128 }: EInvoiceQrProps) {
  const { modules, path } = useMemo(() => {
    const matrix = encode(value, { ecc: "M", border: 2 }).data;
    let d = "";
    matrix.forEach((row, y) =>
      row.forEach((dark, x) => {
        if (dark) d += `M${x} ${y}h1v1h-1z`;
      }),
    );
    return { modules: matrix.length, path: d };
  }, [value]);

  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${modules} ${modules}`}
      shapeRendering="crispEdges"
      className="einvoice-qr"
    >
      <rect width={modules} height={modules} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
