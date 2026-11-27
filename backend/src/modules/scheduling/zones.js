/**
 * Zone planning helpers.
 *
 * A branch's PIN codes are grouped into delivery zones (see DEFAULT_ZONES in shared). The evening plan works per zone:
 *   - the forecast is added up per zone (the manager may type their own number for any zone),
 *   - each window's capacity, which comes from the agents on shift, is shared between zones by expected demand,
 *   - every agent gets a territory (one zone, or two small neighbouring zones), so routes do not cross.
 */
import {
  SHIFT_TEMPLATE_TIMES,
  WINDOW_IDS,
  addDays,
  haversineMeters,
  pinInfo,
  weekday,
  zoneOfPin,
  zonesOfBranch,
} from "@saarvyn/shared";

export { zonesOfBranch, zoneOfPin };

/** Saves default zones on a branch that has none yet, and returns the branch's zones. */
export async function ensureBranchZones(db, b) {
  if (b.zones?.length) return b.zones;
  const zones = zonesOfBranch({ ...b, pins: b.pinCodes });
  if (zones.length) await db.m.Branch.updateOne({ _id: b._id }, { $set: { zones } });
  b.zones = zones;
  return zones;
}

/** Centre point of a zone (average of its PIN code centroids). */
export function zoneCentre(zone, pinsWithCoords = []) {
  const pts = zone.pins
    .map((p) => pinsWithCoords.find((x) => x.pin === p) ?? pinInfo(p))
    .filter((p) => p && p.lat !== undefined);
  if (!pts.length) return null;
  return { lat: pts.reduce((s, p) => s + p.lat, 0) / pts.length, lng: pts.reduce((s, p) => s + p.lng, 0) / pts.length };
}

/** Adds PIN level numbers up to zones: { [zone]: value }. */
export function sumByZone(zones, perPin) {
  const out = Object.fromEntries(zones.map((z) => [z.code, 0]));
  for (const [pin, v] of Object.entries(perPin)) {
    const z = zoneOfPin(zones, pin);
    if (z) out[z] += v;
  }
  return out;
}

/**
 * Shares each window's total capacity between zones in proportion to expected demand (largest remainder rounding),
 * never below what customers already reserved in a zone and window.
 */
export function splitCapacity(windowTotals, zones, demand, reserved = new Map()) {
  const cells = [];
  const totalDemand = zones.reduce((s, z) => s + Math.max(0, demand[z.code] ?? 0), 0);
  for (const w of Object.keys(windowTotals)) {
    const total = Math.max(0, Math.round(windowTotals[w]));
    const raw = zones.map((z) => {
      const share = totalDemand > 0 ? Math.max(0, demand[z.code] ?? 0) / totalDemand : 1 / zones.length;
      return { zone: z.code, exact: total * share };
    });
    let given = 0;
    for (const r of raw) {
      r.units = Math.floor(r.exact);
      given += r.units;
    }
    for (const r of [...raw].sort((a, b) => b.exact - Math.floor(b.exact) - (a.exact - Math.floor(a.exact)))) {
      if (given >= total) break;
      r.units++;
      given++;
    }
    for (const r of raw)
      cells.push({ window: w, zone: r.zone, units: Math.max(r.units, reserved.get(`${w}:${r.zone}`) ?? 0) });
  }
  return cells;
}

/** Parcel units an agent can carry in a day: stops limit, at most the vehicle's units per run times two runs. */
export const agentDayUnits = (a) => Math.min((a.maxStops ?? 32) * 1.3, (a.capacityUnits ?? 40) * 2);

/**
 * Gives every agent a territory. Zones with more expected work get more agents. When there are fewer agents than
 * zones, the smallest zones are joined to their nearest neighbour so one agent covers both. Agents start nearest to
 * their home base where possible.
 */
export function assignTerritories(zones, agents, demand, pinsWithCoords = []) {
  if (!agents.length || !zones.length) return [];
  const centres = new Map(zones.map((z) => [z.code, zoneCentre(z, pinsWithCoords)]));
  // Groups of zones: start with one group per zone and join the two smallest neighbours until groups <= agents.
  let groups = zones.map((z) => ({ zones: [z.code], demand: demand[z.code] ?? 0 }));
  const dist = (a, b) => {
    const ca = centres.get(a.zones[0]);
    const cb = centres.get(b.zones[0]);
    return ca && cb ? haversineMeters(ca, cb) : 0;
  };
  while (groups.length > agents.length) {
    groups.sort((a, b) => a.demand - b.demand);
    const smallest = groups.shift();
    let best = 0;
    for (let i = 1; i < groups.length; i++) if (dist(smallest, groups[i]) < dist(smallest, groups[best])) best = i;
    groups[best] = { zones: [...groups[best].zones, ...smallest.zones], demand: groups[best].demand + smallest.demand };
  }
  // Agents per group: one each, then the rest to the groups with the most work per agent.
  const count = groups.map(() => 1);
  for (let left = agents.length - groups.length; left > 0; left--) {
    let k = 0;
    for (let i = 1; i < groups.length; i++) if (groups[i].demand / count[i] > groups[k].demand / count[k]) k = i;
    count[k]++;
  }
  // Vans go to the busiest groups; then each agent goes to the open group nearest their home base.
  const pool = [...agents].sort(
    (a, b) => (b.vehicle === "VAN") - (a.vehicle === "VAN") || (b.capacityUnits ?? 0) - (a.capacityUnits ?? 0),
  );
  const order = groups.map((g, i) => i).sort((a, b) => groups[b].demand - groups[a].demand);
  const out = [];
  for (const gi of order) {
    for (let n = 0; n < count[gi]; n++) {
      const c = centres.get(groups[gi].zones[0]);
      let pick = 0;
      if (c && n > 0)
        for (let i = 1; i < pool.length; i++)
          if (
            pool[i].homeBase &&
            pool[pick].homeBase &&
            haversineMeters(pool[i].homeBase, c) < haversineMeters(pool[pick].homeBase, c)
          )
            pick = i;
      const [a] = pool.splice(pick, 1);
      if (a) out.push({ agentId: a.id, zones: groups[gi].zones });
    }
  }
  return out;
}

/**
 * What each zone's agents can deliver in a day. An agent who covers several zones counts towards each in proportion to
 * that zone's expected parcels among their zones (equally when nothing is expected).
 */
export function zoneAgentUnits(zoneCodes, territories, agents, demand) {
  const byId = new Map(agents.map((a) => [String(a.id), a]));
  const out = Object.fromEntries(zoneCodes.map((z) => [z, 0]));
  for (const t of territories) {
    const a = byId.get(String(t.agentId));
    if (!a) continue;
    const total = t.zones.reduce((x, z) => x + Math.max(0, demand[z] ?? 0), 0);
    for (const z of t.zones) {
      if (out[z] === undefined) continue;
      const share = total > 0 ? Math.max(0, demand[z] ?? 0) / total : 1 / t.zones.length;
      out[z] += agentDayUnits(a) * share;
    }
  }
  return out;
}

/**
 * Lets agents follow the work: while one zone has much more expected work for its agents than another, an agent whose
 * zones are quiet also covers the busy zone (the nearest such agent first). Agents keep their own zones too, and cover
 * at most three zones. Returns new territories; the input is not changed.
 */
export function balanceTerritories(zones, agents, territories, demand, pinsWithCoords = []) {
  const codes = zones.map((z) => z.code);
  const centres = new Map(zones.map((z) => [z.code, zoneCentre(z, pinsWithCoords)]));
  const terr = territories.map((t) => ({ agentId: String(t.agentId), zones: [...t.zones] }));
  const totalDemand = codes.reduce((x, z) => x + Math.max(0, demand[z] ?? 0), 0);
  if (!terr.length || totalDemand <= 0) return terr;
  for (let step = 0; step < terr.length * 2; step++) {
    const cap = zoneAgentUnits(codes, terr, agents, demand);
    const totalCap = Object.values(cap).reduce((x, y) => x + y, 0) || 1;
    // Load = share of the work divided by share of the agents' capacity (1 is balanced).
    const load = Object.fromEntries(
      codes.map((z) => [z, Math.max(0, demand[z] ?? 0) / totalDemand / Math.max(1e-9, cap[z] / totalCap)]),
    );
    const busy = [...codes].sort((a, b) => load[b] - load[a])[0];
    if (load[busy] <= 1.15) break;
    const cb = centres.get(busy);
    const candidates = terr
      .filter((t) => !t.zones.includes(busy) && t.zones.length < 3 && t.zones.every((z) => load[z] < 0.9))
      .map((t) => {
        const cz = centres.get(t.zones[0]);
        return { t, d: cb && cz ? haversineMeters(cb, cz) : 0 };
      })
      .sort((a, b) => a.d - b.d);
    if (!candidates.length) break;
    candidates[0].t.zones.push(busy);
  }
  return terr;
}

/**
 * Keeps each zone's capacity within what its agents can deliver: units above that move to zones (same window first)
 * that still have room; what no zone can take is dropped, so customers are never offered slots nobody can serve.
 * Never goes below units already booked.
 */
export function capCellsToAgents(cells, zoneCap, reserved = new Map()) {
  const out = cells.map((c) => ({ ...c }));
  const used = {};
  for (const c of out) used[c.zone] = (used[c.zone] ?? 0) + c.units;
  const room = (z) => Math.floor((zoneCap[z] ?? 0) - (used[z] ?? 0));
  for (const z of Object.keys(used)) {
    let excess = Math.ceil((used[z] ?? 0) - (zoneCap[z] ?? 0));
    if (excess <= 0) continue;
    // Take from this zone's biggest windows first, never below what is already booked.
    for (const c of out.filter((x) => x.zone === z).sort((a, b) => b.units - a.units)) {
      if (excess <= 0) break;
      const floor = reserved.get(`${c.window}:${c.zone}`) ?? 0;
      const take = Math.min(excess, Math.max(0, c.units - floor));
      if (!take) continue;
      c.units -= take;
      used[z] -= take;
      excess -= take;
      // Give it to zones with room, in the same window.
      let left = take;
      for (const d of out
        .filter((x) => x.window === c.window && x.zone !== z)
        .sort((a, b) => room(b.zone) - room(a.zone))) {
        if (left <= 0) break;
        const give = Math.min(left, Math.max(0, room(d.zone)));
        if (!give) continue;
        d.units += give;
        used[d.zone] += give;
        left -= give;
      }
    }
  }
  return out;
}

/**
 * Makes sure agents are rostered for a day: when a branch has no shifts for the date, last week's roster for the same
 * weekday is copied (or each agent's usual template). Managers can change it in Shifts and leave.
 */
export async function ensureRoster(db, b, date) {
  if (await db.m.Shift.exists({ branchId: b._id, date })) return 0;
  const agents = await db.m.Employee.find({ branchId: b._id, role: "DELIVERY_AGENT", status: "ACTIVE" }).lean();
  if (!agents.length) return 0;
  const lastWeek = await db.m.Shift.find({ branchId: b._id, date: addDays(date, -7) }).lean();
  const recent = await db.m.Shift.find({ branchId: b._id, date: { $lt: date } })
    .sort({ date: -1 })
    .limit(agents.length * 7)
    .lean();
  const usual = new Map();
  for (const s of recent) if (!usual.has(String(s.agentId))) usual.set(String(s.agentId), s);
  const rows = [];
  for (const a of agents) {
    const prev = lastWeek.find((s) => String(s.agentId) === String(a._id));
    if (lastWeek.length && !prev) continue; // was off on this weekday last week
    const t = prev ?? usual.get(String(a._id));
    const template = t?.template && t.template !== "CUSTOM" ? t.template : "MORNING";
    const times = t?.start ? { start: t.start, end: t.end } : SHIFT_TEMPLATE_TIMES[template];
    rows.push({
      branchId: b._id,
      agentId: a._id,
      date,
      template,
      ...times,
      source: "AI_SUGGESTION",
      status: "ROSTERED",
      isDemo: !!b.isDemo,
    });
  }
  if (!rows.length && weekday(date) !== 0) return 0;
  await db.m.Shift.insertMany(rows, { ordered: false }).catch(() => undefined);
  return rows.length;
}

export const WINDOWS_ALL = WINDOW_IDS;
