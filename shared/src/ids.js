/** Human ID formats (01 §3, 05). Every generator takes a counter value from the `counters` collection. */
export const ID_PATTERNS = {
  parcel: /^SAR-[A-Z]{3}-\d{4}-\d{6}$/,
  return: /^RET-[A-Z]{3}-\d{4}-\d{6}$/,
  zone: /^Z-[A-Z]{3}-[A-Z0-9]{2,4}$/,
  branch: /^[A-Z]{3}-\d{3}$/,
  warehouse: /^[A-Z]{3}-WH-\d{3}$/,
  employee: /^SAR-[A-Z]{3}-[A-Z]\d{3}$/,
  incident: /^INC-[A-Z]{3}-\d{4}-\d{6}$/,
  ticket: /^TKT-\d{4}-\d{6}$/,
  manifest: /^MAN-[A-Z0-9]{2,6}-\d{8}-\d{4}$/,
  customer: /^CUS-\d{6}$/,
  invoice: /^INV-[A-Z0-9]{2,6}-\d{4}-\d{2}$/,
  decision: /^AID-\d{8}-[A-Z]{3}-\d{4}$/,
  dataRequest: /^DR-\d{4}-\d{4}$/,
  apiKey: /^sar_live_[A-Z0-9]{2,6}_[A-Za-z0-9]{24,}$/,
  pin: /^\d{6}$/,
};
const pad = (n, w) => String(n).padStart(w, "0");
/** City code from a branch code: HYD-001 → HYD. */
export const cityOf = (branchCode) => branchCode.slice(0, 3).toUpperCase();
export const parcelCode = (city, year, seq) => `SAR-${city}-${year}-${pad(seq, 6)}`;
export const returnCode = (city, year, seq) => `RET-${city}-${year}-${pad(seq, 6)}`;
export const incidentCode = (city, year, seq) => `INC-${city}-${year}-${pad(seq, 6)}`;
export const ticketCode = (year, seq) => `TKT-${year}-${pad(seq, 6)}`;
export const customerCode = (seq) => `CUS-${pad(seq, 6)}`;
/** yyyymmdd from an IST date string YYYY-MM-DD. */
export const compactDate = (istDate) => istDate.replace(/-/g, "");
export const manifestCode = (partner, istDate, seq) => `MAN-${partner}-${compactDate(istDate)}-${pad(seq, 4)}`;
export const invoiceCode = (partner, year, month) => `INV-${partner}-${year}-${pad(month, 2)}`;
export const decisionCode = (istDate, city, seq) => `AID-${compactDate(istDate)}-${city}-${pad(seq, 4)}`;
export const dataRequestCode = (year, seq) => `DR-${year}-${pad(seq, 4)}`;
export const agentCode = (city, seq) => `SAR-${city}-A${pad(seq, 3)}`;
export const operatorCode = (city, seq) => `SAR-${city}-W${pad(seq, 3)}`;
export const staffCode = (city, letter, seq) => `SAR-${city}-${letter.toUpperCase()}${pad(seq, 3)}`;
export const warehouseCode = (city, seq) => `${city}-WH-${pad(seq, 3)}`;
export const zoneCode = (city, slot) => `Z-${city}-${slot}`;
/** Counter document ids. */
export const counterKey = {
  parcel: (city, year) => `parcel:${city}:${year}`,
  return: (city, year) => `return:${city}:${year}`,
  incident: (city, year) => `incident:${city}:${year}`,
  ticket: (year) => `ticket:${year}`,
  customer: () => "customer",
  manifest: (partner, istDate) => `manifest:${partner}:${istDate}`,
  decision: (istDate, city) => `decision:${istDate}:${city}`,
  dataRequest: (year) => `datarequest:${year}`,
  employee: (city, letter) => `employee:${city}:${letter}`,
};
/** 04 §12 normalisation for scan input. */
export const normaliseCode = (raw) => raw.trim().toUpperCase().replace(/\s+/g, "");
export function classifyCode(raw) {
  const code = normaliseCode(raw);
  if (ID_PATTERNS.parcel.test(code)) return { kind: "PARCEL", code };
  if (ID_PATTERNS.return.test(code)) return { kind: "RETURN", code };
  if (ID_PATTERNS.zone.test(code)) return { kind: "ZONE", code };
  return { kind: "EXTERNAL", code };
}
