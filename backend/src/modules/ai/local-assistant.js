/**
 * SAARVYN's own assistant: answers without any outside AI service.
 *
 * It recognises what a question is about (a parcel code, tomorrow's forecast, late stops, agent workload, slots, costs,
 * a "what if" with a percentage...), runs the same read only tools the online model would use, and writes the answer
 * from the numbers. Each role only gets the tools it is allowed (a manager only sees their own branch).
 * When an OpenRouter key is set, free form questions go to the online model and this is the backup.
 */
import { formatDay, pinInfo } from "@saarvyn/shared";

const rupees = (paise) => `₹${Math.round((paise ?? 0) / 100).toLocaleString("en-IN")}`;
const pct = (v) => (v === null || v === undefined || Number.isNaN(v) ? "n/a" : `${Math.round(v * 1000) / 10}%`);
const time = (d) => (d ? new Date(d).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "n/a");
const n = (v) => Math.round(v ?? 0).toLocaleString("en-IN");

/** Intents in priority order: the first whose pattern matches (and whose tool the role has) answers. */
const INTENTS = [
  { tool: "explain_decision", test: (m) => /\bAID-[A-Z0-9-]+/i.test(m), args: (m) => ({ code: m.match(/\bAID-[A-Z0-9-]+/i)[0] }) },
  { tool: "ticket_context", test: (m) => /\bTKT-[A-Z0-9-]+/i.test(m), args: (m) => ({ ticketCode: m.match(/\bTKT-[A-Z0-9-]+/i)[0] }) },
  {
    tool: "find_parcel",
    test: (m) => /\b(SAR-[A-Z]{3}-\d{4}-\d{6}|[A-Z]{3}-[A-Z0-9]+-\d+[A-Z0-9-]*|\d{3}-\d{7}-\d{7})\b/i.test(m),
    args: (m) => ({ code: m.match(/\b(SAR-[A-Z]{3}-\d{4}-\d{6}|[A-Z]{3}-[A-Z0-9]+-\d+[A-Z0-9-]*|\d{3}-\d{7}-\d{7})\b/i)[0].toUpperCase() }),
  },
  {
    tool: "run_whatif",
    test: (m) => /what if|what happens if|simulate|suppose/i.test(m),
    args: (m) => {
      const p = m.match(/(-?\d+(?:\.\d+)?)\s*%/);
      const down = /(drop|fall|less|decrease|down|reduce)/i.test(m);
      const absent = m.match(/(\d+)\s*(agents?|riders?|drivers?)\s*(are\s*)?(absent|off|missing|on leave)/i);
      const traffic = /traffic|rain|monsoon/i.test(m) && p ? Number(p[1]) : 0;
      return {
        demandChangePct: p && !traffic ? (down ? -Math.abs(Number(p[1])) : Number(p[1])) : 0,
        agentsAbsent: absent ? Number(absent[1]) : 0,
        trafficSlowdownPct: traffic,
      };
    },
  },
  { tool: "my_next_stop", test: (m) => /next (stop|delivery|customer)|where (do i|should i) go/i.test(m), args: () => ({}) },
  { tool: "my_progress", test: (m) => /how many|left|progress|done|remaining/i.test(m), args: () => ({}), roles: ["DELIVERY_AGENT"] },
  { tool: "at_risk_parcels", test: (m) => /risk|late|delay|miss|behind/i.test(m), args: () => ({}) },
  { tool: "cost_insights", test: (m) => /cost|saving|losing money|spend|expensive|overtime/i.test(m), args: () => ({}) },
  { tool: "branch_ranking", test: (m) => /rank|best branch|worst branch|health|which branch|compare/i.test(m), args: () => ({}) },
  { tool: "slot_utilisation", test: (m) => /slot|window|capacity|full|booked/i.test(m), args: (m) => ({ date: /today/i.test(m) ? undefined : undefined }) },
  { tool: "agent_workload", test: (m) => /agent|rider|overload|workload|busy|who is|stops/i.test(m), args: () => ({}) },
  { tool: "forecast_tomorrow", test: (m) => /tomorrow|forecast|expect|plan|demand|look like/i.test(m), args: () => ({}) },
  { tool: "get_kpis", test: (m) => /on.?time|kpi|perform|how (are|is|did)|revenue|deliver|week|month|today/i.test(m), args: () => ({}) },
];

/** Branch named in the question ("Hyderabad", "BLR-001"), for admins who can see every branch. */
function branchIn(m) {
  if (/hyderabad|\bhyd\b|HYD-001/i.test(m)) return "HYD-001";
  if (/bengaluru|bangalore|\bblr\b|BLR-001/i.test(m)) return "BLR-001";
  return undefined;
}

const FORMAT = {
  explain_decision: (r) =>
    r.error ? r.error : `${r.code} (${r.capability}): ${r.title}. ${r.explanation ?? ""}${r.fallbackUsed ? " The rule based fallback was used." : ""}${r.undoneAt ? " It was undone." : ""}`,
  ticket_context: (r) =>
    r.error ? r.error : `Ticket ${r.code}, "${r.subject}", is ${String(r.status).toLowerCase().replace(/_/g, " ")}.${r.parcel ? ` Its parcel ${r.parcel.code} is ${String(r.parcel.status).toLowerCase().replace(/_/g, " ")}.` : ""}`,
  find_parcel: (r) => {
    if (r.error) return r.error;
    const when = r.deliveryDate ? ` for ${formatDay(r.deliveryDate)}${r.window ? ` (${r.window})` : ""}` : "";
    return `Parcel ${r.code} is ${String(r.status).toLowerCase().replace(/_/g, " ")}${when}. Attempts so far: ${r.attempts ?? 0}. Latest events: ${r.events.map((e) => `${e.type} at ${time(e.at)}`).join(", ") || "none"}.`;
  },
  run_whatif: (r) => {
    const sc = r.scenario ?? {};
    const change = [sc.demandChangePct ? `demand ${sc.demandChangePct > 0 ? "+" : ""}${sc.demandChangePct}%` : "", sc.agentsAbsent ? `${sc.agentsAbsent} agents absent` : "", sc.trafficSlowdownPct ? `traffic ${sc.trafficSlowdownPct}% slower` : ""].filter(Boolean).join(", ") || "no change";
    return `I simulated tomorrow ${r.runs ?? 20} times with ${change}. Expected on time rate ${pct(r.expectedOnTimeRate?.mean)} (between ${pct(r.expectedOnTimeRate?.mean - (r.expectedOnTimeRate?.p90 - r.expectedOnTimeRate?.mean))} and ${pct(r.expectedOnTimeRate?.p90)}), about ${n(r.lateStops?.mean)} late stops and ${n(r.overtimeMinutes?.mean)} overtime minutes. Recommended agents: ${r.recommendedAgents ?? "n/a"}.`;
  },
  my_next_stop: (r) => (r.message ? r.message : `Next is stop ${r.seq}${r.customer ? ` for ${r.customer}` : ""} in window ${r.window}, around ${time(r.eta)}.${r.address ? ` Address: ${r.address}.` : ""}`),
  my_progress: (r) => `You have done ${r.done} of ${r.total} stops today. ${r.left} left.`,
  at_risk_parcels: (r) =>
    !r.atRisk?.length
      ? `No stops are at risk right now${r.checkedAt ? ` (last check at ${time(r.checkedAt)})` : ""}.`
      : `${r.atRisk.length} stops may miss their window (last check at ${time(r.checkedAt)}). Highest risk: ${r.atRisk
          .slice(0, 3)
          .map((x) => `${x.parcelCode ?? "a stop"} in ${x.window} (${pct(x.riskProb)} risk${x.action === "AUTO_SWAP" ? ", swapped to a nearer agent" : ""})`)
          .join(", ")}.`,
  cost_insights: (r) => {
    const items = r.recommendations ?? [];
    return items.length
      ? `Biggest savings (estimates): ${items
          .slice(0, 3)
          .map((x) => `${x.text}${x.monthlySavingPaise ? ` About ${rupees(x.monthlySavingPaise)} a month.` : ""}`)
          .join(" ")}`
      : "No clear cost drivers found for this period.";
  },
  branch_ranking: (r) =>
    r.length
      ? `Branch health: ${r.map((b, i) => `${i + 1}. ${b.code} ${Math.round(b.score)} of 100${b.trend === "UP" ? " (improving)" : b.trend === "DOWN" ? " (declining)" : ""}`).join(", ")}. ${r[0].drivers?.[0] ?? ""}`.trim()
      : "No branches to rank yet.",
  slot_utilisation: (r) =>
    !r.windows?.length
      ? `There is no slot plan for ${formatDay(r.date)} yet.`
      : `Slots for ${formatDay(r.date)}: ${r.windows.map((w) => `${w.window} ${w.reservedUnits} of ${w.capacityUnits} booked`).join(", ")}. Overall ${pct(r.overall)} booked.`,
  agent_workload: (r) => {
    if (!r.length) return "No routes are planned for today yet.";
    const busiest = [...r].sort((a, b) => b.stops - a.stops);
    return `${r.length} routes today. ${busiest
      .slice(0, 5)
      .map((a) => `${a.agent}: ${a.done} of ${a.stops} stops done, finishing around ${time(a.finish)}`)
      .join("; ")}.`;
  },
  forecast_tomorrow: (r) =>
    r.error
      ? r.error
      : `Tomorrow (${formatDay(r.date)}) ${r.branch} expects about ${n(r.expectedParcels)} parcels with ${r.agentsRostered} agents on shift. Busiest areas: ${r.topPins
          .slice(0, 3)
          .map((x) => `${x.locality ?? pinInfo(x.pin)?.locality ?? x.pin} (${n(x.p50)})`)
          .join(", ")}.${r.plan ? ` The plan is ${String(r.plan.status).toLowerCase()} with ${n(r.plan.capacityUnits)} units of capacity.` : " No plan has been made yet."}`,
  get_kpis: (r) =>
    `In the last 7 days: ${n(r.delivered)} delivered, on time rate ${pct(r.onTimeRate)}, first attempt success ${pct(r.firstAttemptSuccess)}, ${n(r.failedAttempts)} failed attempts, ${n(r.rtoHandedOver)} returned to the partner.${r.revenuePaise !== undefined ? ` Revenue ${rupees(r.revenuePaise)}, cost ${rupees(r.costPaise)} (estimate).` : ""}`,
};

/**
 * Answers a question with the role's own tools. Returns { text, toolsUsed: [{name,label}], citations }.
 */
export async function localAnswer(chat, p, g, message) {
  const tools = chat.toolsFor(p.role);
  const allowed = new Map(tools.map((t) => [t.name, t]));
  for (const intent of INTENTS) {
    if (!allowed.has(intent.tool) || !intent.test(message)) continue;
    if (intent.roles && !intent.roles.includes(p.role)) continue;
    const tool = allowed.get(intent.tool);
    const args = { ...intent.args(message), branch: branchIn(message) };
    try {
      const result = await tool.run(args, p, g);
      const text = (FORMAT[intent.tool] ?? ((x) => JSON.stringify(x).slice(0, 800)))(result);
      return { text, toolsUsed: [{ name: tool.name, label: tool.label }] };
    } catch (e) {
      return { text: e?.message ?? "I could not read that data just now.", toolsUsed: [{ name: tool.name, label: tool.label }] };
    }
  }
  const examples = {
    SUPER_ADMIN: ["Which branch has the best health score?", "What if Hyderabad volume grows 30%?", "Where are we losing money?"],
    OPS_ADMIN: ["Which stops are at risk?", "Compare branches"],
    BRANCH_MANAGER: ["What does tomorrow look like?", "Which agents are overloaded?", "How full are tomorrow's slots?"],
    SUPPORT_EXECUTIVE: ["Where is parcel SAR-HYD-2026-000001?", "Summarise ticket TKT-..."],
    PARTNER_USER: ["How did we perform this week?", "Where is shipment AMZ-..."],
    DELIVERY_AGENT: ["What is my next stop?", "How many stops are left?"],
  }[p.role] ?? [];
  return {
    text: `I can answer questions about your data, for example: ${examples.map((e) => `"${e}"`).join(", ")}.`,
    toolsUsed: [],
  };
}
