import { jofotaraProvider } from "./jofotara";

import type { EInvoicingProvider, EInvoicingProviderId } from "./types";

export * from "./types";
export {
  buildJoFotaraXml,
  formatAmount,
  JOFOTARA_STANDARD_RATES,
  JOFOTARA_SUBMIT_URL,
  jofotaraProvider,
  jofotaraTotals,
  jofotaraTypeName,
  parseJoFotaraResponse,
  submitToJoFotara,
  testJoFotaraConnection,
  validateJoFotaraXml,
} from "./jofotara";
export { einvoiceFromErpNext, einvoiceNumberOf, einvoicePhone } from "./erpnext";
export type {
  EInvoiceFromErpNextParams,
  EInvoiceTaxTreatment,
  ErpNextEInvoiceItem,
  ErpNextEInvoiceSource,
  ErpNextEInvoiceTax,
} from "./erpnext";
export { parseXml, type XmlElement } from "./xml";

const PROVIDERS: Record<EInvoicingProviderId, EInvoicingProvider> = {
  jofotara: jofotaraProvider,
};

/** The provider a school's settings name. */
export function einvoicingProvider(id: EInvoicingProviderId): EInvoicingProvider {
  return PROVIDERS[id];
}
