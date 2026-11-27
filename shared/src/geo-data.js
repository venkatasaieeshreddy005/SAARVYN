export const HYD_PINS = [
  { pin: "500084", locality: "Kondapur", lat: 17.4622, lng: 78.3568 },
  { pin: "500032", locality: "Gachibowli", lat: 17.4401, lng: 78.3489 },
  { pin: "500081", locality: "Madhapur / Hitech City", lat: 17.4483, lng: 78.3915 },
  { pin: "500072", locality: "Kukatpally", lat: 17.4948, lng: 78.3996 },
  { pin: "500016", locality: "Ameerpet / Begumpet", lat: 17.4375, lng: 78.4482 },
  { pin: "500034", locality: "Banjara Hills", lat: 17.4156, lng: 78.4347 },
  { pin: "500033", locality: "Jubilee Hills", lat: 17.4319, lng: 78.4073 },
  { pin: "500003", locality: "Secunderabad", lat: 17.4399, lng: 78.4983 },
  { pin: "500049", locality: "Miyapur", lat: 17.4968, lng: 78.3614 },
  { pin: "500089", locality: "Manikonda", lat: 17.405, lng: 78.3866 },
  { pin: "500014", locality: "Kompally", lat: 17.536, lng: 78.487 },
  { pin: "500039", locality: "Uppal", lat: 17.4058, lng: 78.5591 },
  { pin: "500074", locality: "LB Nagar", lat: 17.3457, lng: 78.5522 },
  { pin: "500060", locality: "Dilsukhnagar", lat: 17.3688, lng: 78.5247 },
  { pin: "500037", locality: "Balanagar", lat: 17.471, lng: 78.444 },
];
export const BLR_PINS = [
  { pin: "560102", locality: "HSR Layout", lat: 12.9116, lng: 77.6474 },
  { pin: "560034", locality: "Koramangala", lat: 12.9352, lng: 77.6245 },
  { pin: "560066", locality: "Whitefield", lat: 12.9698, lng: 77.75 },
  { pin: "560038", locality: "Indiranagar", lat: 12.9784, lng: 77.6408 },
  { pin: "560100", locality: "Electronic City", lat: 12.8452, lng: 77.6602 },
  { pin: "560037", locality: "Marathahalli", lat: 12.9569, lng: 77.7011 },
  { pin: "560076", locality: "BTM Layout", lat: 12.9166, lng: 77.6101 },
  { pin: "560041", locality: "Jayanagar", lat: 12.9308, lng: 77.5838 },
  { pin: "560078", locality: "JP Nagar", lat: 12.9063, lng: 77.5857 },
  { pin: "560103", locality: "Bellandur", lat: 12.9304, lng: 77.6784 },
  { pin: "560024", locality: "Hebbal", lat: 13.0358, lng: 77.597 },
  { pin: "560064", locality: "Yelahanka", lat: 13.1007, lng: 77.5963 },
  { pin: "560003", locality: "Malleshwaram", lat: 13.0035, lng: 77.571 },
  { pin: "560070", locality: "Banashankari", lat: 12.9255, lng: 77.5468 },
  { pin: "560099", locality: "Bommasandra", lat: 12.8166, lng: 77.695 },
];
export const LIVE_BRANCHES = [
  {
    code: "HYD-001",
    city: "Hyderabad",
    state: "Telangana",
    warehouse: {
      code: "HYD-WH-001",
      name: "Hyderabad hub",
      address: "Plot 14, IDA Balanagar, Hyderabad 500037",
      capacityUnits: 1200,
    },
    depot: { lat: 17.471, lng: 78.444 },
    pins: HYD_PINS,
  },
  {
    code: "BLR-001",
    city: "Bengaluru",
    state: "Karnataka",
    warehouse: {
      code: "BLR-WH-001",
      name: "Bengaluru hub",
      address: "Plot 22, Bommasandra Industrial Area, Bengaluru 560099",
      capacityUnits: 1400,
    },
    depot: { lat: 12.8166, lng: 77.695 },
    pins: BLR_PINS,
  },
];
/** D-13: 16 planned cities (status PLANNED, no PINs). */
export const PLANNED_CITIES = [
  { city: "Mumbai", code: "BOM-001", state: "Maharashtra", lat: 19.076, lng: 72.8777 },
  { city: "Delhi NCR", code: "DEL-001", state: "Delhi", lat: 28.6139, lng: 77.209 },
  { city: "Chennai", code: "MAA-001", state: "Tamil Nadu", lat: 13.0827, lng: 80.2707 },
  { city: "Kolkata", code: "CCU-001", state: "West Bengal", lat: 22.5726, lng: 88.3639 },
  { city: "Pune", code: "PUN-001", state: "Maharashtra", lat: 18.5204, lng: 73.8567 },
  { city: "Visakhapatnam", code: "VTZ-001", state: "Andhra Pradesh", lat: 17.6868, lng: 83.2185 },
  { city: "Amaravati", code: "AMR-001", state: "Andhra Pradesh", lat: 16.5062, lng: 80.648 },
  { city: "Ahmedabad", code: "AMD-001", state: "Gujarat", lat: 23.0225, lng: 72.5714 },
  { city: "Jaipur", code: "JAI-001", state: "Rajasthan", lat: 26.9124, lng: 75.7873 },
  { city: "Lucknow", code: "LKO-001", state: "Uttar Pradesh", lat: 26.8467, lng: 80.9462 },
  { city: "Surat", code: "STV-001", state: "Gujarat", lat: 21.1702, lng: 72.8311 },
  { city: "Indore", code: "IDR-001", state: "Madhya Pradesh", lat: 22.7196, lng: 75.8577 },
  { city: "Kochi", code: "COK-001", state: "Kerala", lat: 9.9312, lng: 76.2673 },
  { city: "Coimbatore", code: "CJB-001", state: "Tamil Nadu", lat: 11.0168, lng: 76.9558 },
  { city: "Chandigarh", code: "IXC-001", state: "Chandigarh", lat: 30.7333, lng: 76.7794 },
  { city: "Bhopal", code: "BHO-001", state: "Madhya Pradesh", lat: 23.2599, lng: 77.4126 },
];
/** Pune PIN codes used by the launch wizard demo and Playwright journey 10. */
export const PUNE_SAMPLE_PINS = [
  { pin: "411001", locality: "Pune Camp", lat: 18.5167, lng: 73.8777 },
  { pin: "411004", locality: "Deccan Gymkhana", lat: 18.5167, lng: 73.8411 },
  { pin: "411014", locality: "Viman Nagar", lat: 18.5679, lng: 73.9143 },
  { pin: "411057", locality: "Hinjawadi", lat: 18.5913, lng: 73.7389 },
];
export const PARTNER_SEEDS = [
  {
    code: "AMZ",
    name: "Amazon (simulated)",
    share: 0.5,
    codShare: 0.18,
    graceDays: 2,
    trackingPrefix: "AMZ-DEMO-1",
    returnRate: 0.07,
  },
  {
    code: "FKP",
    name: "Flipkart (simulated)",
    share: 0.32,
    codShare: 0.26,
    graceDays: 2,
    trackingPrefix: "FKP-DEMO-2",
    returnRate: 0.07,
  },
  {
    code: "MYN",
    name: "Myntra (simulated)",
    share: 0.18,
    codShare: 0.12,
    graceDays: 3,
    trackingPrefix: "MYN-DEMO-3",
    returnRate: 0.14,
  },
];
export const ALL_LIVE_PINS = [...HYD_PINS, ...BLR_PINS];
export const pinInfo = (pin) => ALL_LIVE_PINS.find((p) => p.pin === pin) ?? PUNE_SAMPLE_PINS.find((p) => p.pin === pin);

/**
 * Delivery zones: neighbouring PIN codes grouped so one or two agents can cover a zone in a window. Slot capacity is
 * planned per zone and window, and each agent's route stays inside their own zone, so routes do not cross.
 * Managers can rename zones; new branches get zones made from their PIN codes.
 */
export const DEFAULT_ZONES = {
  "HYD-001": [
    { code: "HYD-Z1", name: "Hitech City", color: "#0F766E", pins: ["500084", "500032", "500081", "500089"] },
    { code: "HYD-Z2", name: "Kukatpally", color: "#B45309", pins: ["500072", "500049", "500037"] },
    { code: "HYD-Z3", name: "Secunderabad", color: "#6D28D9", pins: ["500003", "500014", "500039"] },
    { code: "HYD-Z4", name: "Central (Ameerpet)", color: "#BE185D", pins: ["500016", "500034", "500033"] },
    { code: "HYD-Z5", name: "Old City", color: "#1D4ED8", pins: ["500074", "500060"] },
  ],
  "BLR-001": [
    { code: "BLR-Z1", name: "Koramangala", color: "#0F766E", pins: ["560034", "560102", "560076"] },
    { code: "BLR-Z2", name: "Indiranagar", color: "#B45309", pins: ["560038", "560003", "560024", "560064"] },
    { code: "BLR-Z3", name: "Whitefield", color: "#6D28D9", pins: ["560066", "560037", "560103"] },
    { code: "BLR-Z4", name: "Jayanagar", color: "#BE185D", pins: ["560041", "560078", "560070"] },
    { code: "BLR-Z5", name: "Electronic City", color: "#1D4ED8", pins: ["560100", "560099"] },
  ],
};

export const ZONE_COLORS = ["#0F766E", "#B45309", "#6D28D9", "#BE185D", "#1D4ED8", "#15803D", "#C2410C", "#0369A1"];

/** Zones of a branch: its saved zones, the defaults for live cities, or one zone per group of up to 4 PIN codes. */
export function zonesOfBranch(branch) {
  if (branch?.zones?.length) return branch.zones;
  if (DEFAULT_ZONES[branch?.code]) return DEFAULT_ZONES[branch.code];
  const pins = (branch?.pins ?? branch?.pinCodes ?? []).map((p) => (typeof p === "string" ? p : p.pin));
  const out = [];
  for (let i = 0; i < pins.length; i += 4)
    out.push({
      code: `${branch?.code ?? "BR"}-Z${out.length + 1}`,
      name: `Zone ${out.length + 1}`,
      color: ZONE_COLORS[out.length % ZONE_COLORS.length],
      pins: pins.slice(i, i + 4),
    });
  return out;
}

/** The zone code a PIN code belongs to (the first zone when a PIN is missing from every zone). */
export function zoneOfPin(zones, pin) {
  return (zones.find((z) => z.pins.includes(pin)) ?? zones[0])?.code ?? null;
}
