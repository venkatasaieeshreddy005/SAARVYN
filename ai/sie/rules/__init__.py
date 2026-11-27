"""Rule based capabilities and decision tables: AI-10, 11, 16, 17, 19, 21, 22, 23, 24, 25."""
from __future__ import annotations

import math
import re
import statistics
from collections import defaultdict
from datetime import UTC, datetime
from typing import Any

# ---------------------------------------------------------------- AI-10 consolidation


def consolidate(parcels: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Customers with ≥2 parcels for the same date who opted in → one stop. Same building, different customers → stop
    grouping only (no customer data sharing). Never delays a parcel (D-04): only parcels already for the same date."""
    groups: list[dict[str, Any]] = []
    by_customer: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for p in parcels:
        if p.get("customerId") and p.get("date"):
            by_customer[(p["customerId"], p["date"])].append(p)
    for (cust, d), ps in by_customer.items():
        if len(ps) >= 2 and all(p.get("optIn", False) for p in ps):
            windows = [p.get("window") for p in ps if p.get("window")]
            groups.append({"groupId": f"CMB-{cust[-6:]}-{d.replace('-', '')}", "kind": "CUSTOMER", "parcelIds": [p["id"] for p in ps],
                           "date": d, "window": windows[0] if windows else None, "stopsSaved": len(ps) - 1})
    by_building: dict[tuple[str, float, float], list[dict[str, Any]]] = defaultdict(list)
    grouped = {pid for g in groups for pid in g["parcelIds"]}
    for p in parcels:
        if p["id"] in grouped or "lat" not in p:
            continue
        by_building[(p.get("date", ""), round(p["lat"], 4), round(p["lng"], 4))].append(p)
    for (d, la, lo), ps in by_building.items():
        custs = {p.get("customerId") for p in ps}
        if len(ps) >= 2 and len(custs) >= 2 and len({p.get("window") for p in ps}) == 1:
            groups.append({"groupId": f"BLD-{abs(hash((la, lo))) % 10**6:06d}-{d.replace('-', '')}", "kind": "BUILDING",
                           "parcelIds": [p["id"] for p in ps], "date": d, "window": ps[0].get("window"), "stopsSaved": len(ps) - 1})
    return groups


# ---------------------------------------------------------------- AI-11 warehouse load


def warehouse_load(capacity_units: int, inbound_by_hour: dict[int, float], outbound_by_hour: dict[int, float], start_units: float) -> dict[str, Any]:
    level = start_units
    curve = []
    peak = (0, start_units)
    for h in range(6, 24):
        level += inbound_by_hour.get(h, 0.0) - outbound_by_hour.get(h, 0.0)
        level = max(0.0, level)
        curve.append({"hour": h, "units": round(level, 1), "pct": round(level / max(1, capacity_units), 3)})
        if level > peak[1]:
            peak = (h, level)
    pct = peak[1] / max(1, capacity_units)
    recs = []
    if pct > 0.85:
        recs.append("Peak above 85% of capacity: dispatch W1 loads first at 08:45 and stage W3 and W4 parcels in zones C and D.")
        recs.append("Ask partners with late manifests to split the handover across two dock slots.")
    elif pct > 0.7:
        recs.append("Load is healthy but above 70%: keep zone A free for unexpected parcels.")
    else:
        recs.append("Capacity is comfortable.")
    return {"peakHour": peak[0], "peakUnits": round(peak[1], 1), "capacityUnits": capacity_units, "peakPct": round(pct, 3),
            "warning": pct > 0.85, "curve": curve, "recommendations": recs}


# ---------------------------------------------------------------- AI-16 branch health


def health_score(m: dict[str, float], company_median_cpd: float) -> tuple[float, dict[str, float]]:
    """30 × on time + 20 × first attempt + 15 × (1 − failed rate normalised) + 15 × utilisation closeness to 0.82
    + 10 × (1 − SLA risk share) + 10 × cost per delivery vs company median (scaled)."""
    on_time = m.get("onTimeRate", 0.0)
    fas = m.get("firstAttemptSuccess", 0.0)
    failed_norm = min(1.0, m.get("failedRate", 0.0) / 0.2)
    util = m.get("utilisation", 0.0)
    util_close = max(0.0, 1 - abs(util - 0.82) / 0.82)
    risk = m.get("slaRiskShare", 0.0)
    cpd = m.get("costPerDelivery", company_median_cpd)
    cost_score = max(0.0, min(1.0, 1 - (cpd - company_median_cpd) / max(1.0, company_median_cpd))) if company_median_cpd else 0.5
    parts = {"onTime": 30 * on_time, "firstAttempt": 20 * fas, "failed": 15 * (1 - failed_norm), "utilisation": 15 * util_close,
             "slaRisk": 10 * (1 - risk), "cost": 10 * cost_score}
    return round(sum(parts.values()), 1), {k: round(v, 2) for k, v in parts.items()}


def slope(values: list[float]) -> float:
    n = len(values)
    if n < 2:
        return 0.0
    xs = list(range(n))
    mx, my = statistics.mean(xs), statistics.mean(values)
    den = sum((x - mx) ** 2 for x in xs)
    return sum((x - mx) * (y - my) for x, y in zip(xs, values)) / den if den else 0.0


def branch_health(branches: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """branches: {branchId, code, city, metrics{...}, prevMetrics{...}, daily[{onTimeRate,...}], failedByWindowPin[{window,pin,locality,failed}]}"""
    cpds = [b["metrics"].get("costPerDelivery", 0) for b in branches if b["metrics"].get("costPerDelivery")]
    median = statistics.median(cpds) if cpds else 0.0
    out: list[dict[str, Any]] = []
    for b in branches:
        score, parts = health_score(b["metrics"], median)
        series = [health_score(d, median)[0] for d in b.get("daily", [])][-7:]
        s = slope(series)
        trend = "UP" if s > 0.3 else "DOWN" if s < -0.3 else "FLAT"
        drivers = []
        prev = b.get("prevMetrics") or {}
        if prev:
            dfail = (b["metrics"].get("failedRate", 0) - prev.get("failedRate", 0)) * 100
            if abs(dfail) >= 1:
                worst = max(b.get("failedByWindowPin", []), key=lambda x: x.get("failed", 0), default=None)
                where = f", mostly {worst['window']} in {worst['locality']}" if worst and dfail > 0 else ""
                drivers.append(f"Failed attempts {'up' if dfail > 0 else 'down'} {abs(dfail):.0f} points{where}")
            dot = (b["metrics"].get("onTimeRate", 0) - prev.get("onTimeRate", 0)) * 100
            if abs(dot) >= 1:
                drivers.append(f"On time rate {'up' if dot > 0 else 'down'} {abs(dot):.0f} points")
        if b["metrics"].get("utilisation", 0) > 0.95:
            drivers.append("Agents are above 95% utilisation")
        elif 0 < b["metrics"].get("utilisation", 0) < 0.6:
            drivers.append("Agents are under used")
        if not drivers:
            drivers.append("Stable against last week")
        out.append({"branchId": b.get("branchId"), "code": b.get("code"), "city": b.get("city"), "score": score, "parts": parts,
                    "trend": trend, "slope": round(s, 3), "drivers": drivers})
    out.sort(key=lambda x: -float(x["score"]))
    for i, r in enumerate(out, start=1):
        r["rank"] = i
    return out


# ---------------------------------------------------------------- AI-17 cost insights


def cost_insights(data: dict[str, Any]) -> list[dict[str, Any]]:
    """data: {agents[{id,name,utilisation,overtimeRiskDays}], repeatAttempts, repeatAttemptCostPaise, penaltiesByPinWindow[{pin,locality,window,count,paise}],
    emptyKmBetweenRuns, costPerKmPaise, incentivePerDeliveryPaise}"""
    recs = []
    under = [a for a in data.get("agents", []) if a.get("utilisation", 1) < 0.6]
    if under:
        saving = int(len(under) * 0.25 * 1_850_000)
        recs.append({"driver": "UNDER_USED_AGENTS", "text": f"{len(under)} agents below 60% utilisation ({', '.join(a['name'] for a in under[:3])}). Move them to peak windows or reduce rostered days.",
                     "monthlySavingPaise": saving, "basis": "ESTIMATE"})
    ot = [a for a in data.get("agents", []) if a.get("overtimeRiskDays", 0) >= 3]
    if ot:
        recs.append({"driver": "OVERTIME_RISK", "text": f"{len(ot)} agents finished after shift end on 3 or more days. Rebalance evening stops or add an evening shift.",
                     "monthlySavingPaise": int(len(ot) * 300_000), "basis": "ESTIMATE"})
    rep = data.get("repeatAttempts", 0)
    if rep:
        cost = int(rep * data.get("repeatAttemptCostPaise", 2500) * 30 / max(1, data.get("days", 30)))
        recs.append({"driver": "REPEAT_ATTEMPTS", "text": f"{rep} repeat attempts in the period. Nudging high risk customers to add an alternate recipient could cut a third of them.",
                     "monthlySavingPaise": cost // 3, "basis": "ESTIMATE"})
    pens = sorted(data.get("penaltiesByPinWindow", []), key=lambda x: -x.get("paise", 0))[:3]
    for p in pens:
        if p.get("count", 0) >= 2:
            recs.append({"driver": "SLA_PENALTIES", "text": f"{p['count']} missed windows in {p.get('locality', p['pin'])} {p['window']}. Lower capacity there by 10% or add a stop buffer.",
                         "monthlySavingPaise": int(p["paise"] * 30 / max(1, data.get("days", 30))), "basis": "ESTIMATE"})
    ekm = data.get("emptyKmBetweenRuns", 0)
    if ekm > 20:
        recs.append({"driver": "EMPTY_KM", "text": f"{ekm:.0f} km driven empty between runs. Load W3 parcels on the first van run when capacity allows.",
                     "monthlySavingPaise": int(ekm * data.get("costPerKmPaise", 600) * 30 / max(1, data.get("days", 30))), "basis": "ESTIMATE"})
    if not recs:
        recs.append({"driver": "NONE", "text": "No significant cost drivers found in this period.", "monthlySavingPaise": 0, "basis": "ESTIMATE"})
    return recs


# ---------------------------------------------------------------- AI-22 exception recommendations


def recommend_exception(ctx: dict[str, Any]) -> dict[str, Any]:
    """Decision table. ctx: {type|reason, risk?, prefWindows?, attempts?, maxAttempts?}"""
    t = ctx.get("type") or ctx.get("reason") or ""
    risk = ctx.get("risk", 0.0)
    prefs = ctx.get("prefWindows") or []
    if t in ("CUSTOMER_UNAVAILABLE",):
        if risk > 0.5 and "W4" in prefs:
            return {"action": "RESCHEDULE_W4", "text": "Suggest W4 (6 PM to 9 PM) tomorrow: the customer prefers evenings and the risk is high."}
        if prefs:
            return {"action": "RESCHEDULE_PREFERRED", "text": f"Offer the customer's preferred window {prefs[0]} tomorrow and suggest adding an alternate recipient."}
        return {"action": "RESCHEDULE", "text": "Send the reschedule link and suggest adding an alternate recipient."}
    if t == "CUSTOMER_RESCHEDULE":
        return {"action": "RESCHEDULE", "text": "Send the reschedule link; no penalty applies."}
    if t == "WRONG_ADDRESS":
        return {"action": "HOLD_AND_CORRECT", "text": "Hold the parcel, email the customer to correct the address and open a support task."}
    if t in ("OTP_LOCKED", "OTP_NOT_AVAILABLE"):
        return {"action": "REISSUE_OTP", "text": "Support calls the customer, then reissues the OTP."}
    if t in ("REFUSED", "CUSTOMER_REJECTED"):
        return {"action": "RTO", "text": "Start return to origin and notify the partner."}
    if t in ("PARCEL_DAMAGED", "DAMAGED_AT_INTAKE"):
        return {"action": "HOLD_NOTIFY_PARTNER", "text": "Hold the parcel and notify the partner with photos."}
    if t in ("CANNOT_ACCESS",):
        return {"action": "ADD_GATE_INSTRUCTIONS", "text": "Ask the customer for gate instructions and reschedule."}
    if t in ("VEHICLE_BREAKDOWN", "AGENT_UNABLE"):
        return {"action": "REASSIGN", "text": "Reassign remaining stops to the nearest agent with capacity."}
    if t in ("MISSING_AT_WAREHOUSE", "MISSING_AT_HANDOVER"):
        return {"action": "SEARCH_ZONES", "text": "Search staging zones and CCTV for the last scan; declare lost only after 48 hours."}
    if t == "COD_MISMATCH":
        return {"action": "RECOUNT", "text": "Recount cash with the agent and check UPI references before writing off."}
    if t == "OVERWEIGHT":
        return {"action": "CORRECT_CLASS", "text": "Correct the class and units; if above 20 kg, return to the partner."}
    if t in ("SLA_BREACH",):
        return {"action": "APPLY_PENALTY", "text": "Penalty is credited automatically; give the customer priority on the next day."}
    if t == "PARTNER_INTEGRATION":
        return {"action": "CONTACT_PARTNER", "text": "Contact the partner's integration team, then replay dead webhooks."}
    if t in ("MANUAL_ENTRY_PATTERN", "ANOMALY"):
        return {"action": "REVIEW", "text": "Review the evidence with the agent; check the scanner and camera."}
    return {"action": "REVIEW", "text": "Review the case and choose an action."}


# ---------------------------------------------------------------- AI-23 returns


def recommend_return(ctx: dict[str, Any]) -> dict[str, Any]:
    recs = []
    prefs = ctx.get("prefWindows") or []
    windows = prefs[:2] if prefs else ["W3", "W2"]
    recs.append({"action": "SUGGEST_WINDOWS", "windows": windows, "text": f"Offer {', '.join(windows)} first, based on the customer's profile."})
    if ctx.get("exchange") and ctx.get("exchangeClass") == "L":
        recs.append({"action": "NEEDS_VAN", "text": "The exchange item is large: plan it on the van."})
    waiting = ctx.get("parcelsWaitingForPartner", 0)
    hours = ctx.get("hoursSinceLastHandover", 0)
    if waiting >= 20 or hours >= 48:
        recs.append({"action": "BATCH_HANDOVER", "text": f"{waiting} parcels waiting for the partner and {hours:.0f} hours since the last handover: schedule a handover batch."})
    return {"recommendations": recs}


# ---------------------------------------------------------------- AI-21 support


CATEGORY_RULES: list[tuple[str, list[str]]] = [
    ("OTP", ["otp", "code", "one time"]),
    ("DAMAGED", ["damaged", "broken", "torn", "crushed", "leak"]),
    ("WRONG_DELIVERY", ["wrong parcel", "wrong item", "not mine", "someone else"]),
    ("MISSING", ["missing", "not received", "never got", "lost", "marked delivered"]),
    ("RETURN", ["return", "exchange", "pickup"]),
    ("ADDRESS", ["address", "flat", "landmark", "location"]),
    ("DELAY", ["late", "delay", "not arrived", "when will", "still waiting", "window"]),
]


def classify_ticket(text: str) -> dict[str, Any]:
    t = text.lower()
    scores = {c: sum(1 for k in kws if k in t) for c, kws in CATEGORY_RULES}
    cat, hits = max(scores.items(), key=lambda kv: kv[1])
    if hits == 0:
        cat = "OTHER"
    urgent = bool(re.search(r"urgent|asap|immediately|today itself|medicine|fraud", t))
    priority = "URGENT" if urgent and cat in ("MISSING", "WRONG_DELIVERY") else "HIGH" if urgent or cat in ("MISSING", "WRONG_DELIVERY") else "NORMAL"
    return {"category": cat, "priority": priority, "confidence": round(min(0.95, 0.5 + 0.15 * hits), 2), "method": "rules"}


def draft_reply(category: str, name: str, timeline: list[dict[str, Any]]) -> str:
    latest = timeline[-1] if timeline else None
    status = f" The latest update is: {latest.get('label', latest.get('type'))} at {latest.get('at')}." if latest else ""
    body = {
        "OTP": "I can see the delivery is waiting for your one time code. I will send a fresh code to your email now.",
        "DELAY": "I am sorry the delivery is taking longer than planned. I have checked the route and will keep you updated.",
        "DAMAGED": "I am sorry the parcel arrived damaged. Please reply with a photo and we will raise it with the seller.",
        "MISSING": "I have started a search with the branch team and will update you within 4 hours.",
        "WRONG_DELIVERY": "I am sorry you received the wrong parcel. We will collect it and trace yours.",
        "RETURN": "Your return pickup can be scheduled from the link in your email. I can also book a window for you.",
        "ADDRESS": "I can update the address if it is inside the same delivery area and the parcel is not yet out for delivery.",
    }.get(category, "Thank you for writing to us. I am looking into this now.")
    return f"Hello {name},\n\n{body}{status}\n\nRegards,\nSAARVYN support"


# ---------------------------------------------------------------- AI-19 SLA risk


def sla_risk(stops: list[dict[str, Any]], now_min: float, threshold_list: float = 0.6, threshold_act: float = 0.8) -> dict[str, Any]:
    """stops: {id, agentId, windowEnd (min), etaMin (projected), failProb, position?, pending}. Probability of missing the
    window from projected lateness (logistic on minutes late) combined with failure risk."""
    out = []
    for s in stops:
        slack = s["windowEnd"] - s["etaMin"]
        p_late = 1 / (1 + math.exp(slack / 12.0))
        p = min(0.99, p_late * (1 + 0.5 * s.get("failProb", 0.0)))
        if p >= threshold_list:
            out.append({**s, "riskProb": round(p, 3), "slackMin": round(slack, 1), "action": "AUTO_SWAP" if p >= threshold_act else "ALERT"})
    out.sort(key=lambda x: -x["riskProb"])
    return {"atRisk": out, "checkedAt": now_min}


def suggest_swaps(at_risk: list[dict[str, Any]], agents: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """For stops ≥ 0.8: swap to a nearby agent who still has slack and capacity. agents: {id, position{lat,lng}, slackMin, unitsFree}."""
    from sie.geo import haversine_km

    swaps = []
    for s in at_risk:
        if s.get("action") != "AUTO_SWAP" or "lat" not in s:
            continue
        cands = [a for a in agents if a["id"] != s["agentId"] and a.get("slackMin", 0) > 30 and a.get("unitsFree", 0) >= s.get("units", 1) and a.get("position")]
        if not cands:
            continue
        best = min(cands, key=lambda a: haversine_km((a["position"]["lat"], a["position"]["lng"]), (s["lat"], s["lng"])))
        dist = haversine_km((best["position"]["lat"], best["position"]["lng"]), (s["lat"], s["lng"]))
        if dist < 6:
            swaps.append({"stopId": s["id"], "parcelIds": s.get("parcelIds", []), "fromAgentId": s["agentId"], "toAgentId": best["id"], "distanceKm": round(dist, 2)})
    return swaps


def crisis_prediction(branches: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Company view: branches likely to miss > 10% tomorrow from plan load vs workforce."""
    out = []
    for b in branches:
        needed = b.get("requiredAgents", 0)
        have = b.get("rosteredAgents", 0) - b.get("expectedAbsent", 0)
        util = b.get("planUtilisation", 0)
        miss = max(0.0, (needed - have) / max(1, needed)) * 0.6 + max(0.0, util - 0.9) * 0.8
        out.append({"branchId": b.get("branchId"), "code": b.get("code"), "expectedMissRate": round(min(0.9, miss), 3), "crisis": miss > 0.10,
                    "text": f"{b.get('code')}: {needed} agents needed, {have:.1f} expected. Plan load {util * 100:.0f}%."})
    return out


# ---------------------------------------------------------------- AI-24 partner monitoring


def partner_monitor(partners: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """partners: {partnerId, code, current{successRate,p95Ms,consecutiveFailures,manifestErrorRate}, baseline[{successRate,p95Ms,manifestErrorRate}]}"""
    out = []
    for p in partners:
        cur = p["current"]
        alerts = []
        for metric, worse_high in (("successRate", False), ("p95Ms", True), ("manifestErrorRate", True)):
            hist = [b[metric] for b in p.get("baseline", []) if metric in b]
            if len(hist) >= 3:
                mu = statistics.mean(hist)
                sd = statistics.pstdev(hist) or max(1e-6, abs(mu) * 0.05)
                z = (cur.get(metric, mu) - mu) / sd
                if (worse_high and z > 3) or (not worse_high and z < -3):
                    alerts.append({"metric": metric, "z": round(z, 2), "value": cur.get(metric), "baseline": round(mu, 4)})
        if cur.get("consecutiveFailures", 0) >= 5:
            alerts.append({"metric": "consecutiveFailures", "value": cur["consecutiveFailures"]})
        status = "INCIDENT" if alerts else "OK"
        out.append({"partnerId": p.get("partnerId"), "code": p.get("code"), "status": status, "alerts": alerts,
                    "text": f"{p.get('code')}: " + ("; ".join(f"{a['metric']} unusual" for a in alerts) if alerts else "healthy")})
    return out


# ---------------------------------------------------------------- AI-25 daily report


def daily_report(d: dict[str, Any]) -> dict[str, Any]:
    k = d.get("kpis", {})
    sections: list[dict[str, Any]] = [
        {"title": "Today in numbers", "lines": [
            f"Delivered {k.get('delivered', 0)} of {k.get('planned', 0)} planned parcels; on time rate {k.get('onTimeRate', 0) * 100:.1f}%.",
            f"First attempt success {k.get('firstAttemptSuccess', 0) * 100:.1f}%; failed attempts {k.get('failed', 0)}; returns picked up {k.get('returnsPicked', 0)}.",
            f"Revenue {k.get('revenue', '₹0')}; cost {k.get('cost', '₹0')}; COD collected {k.get('cod', '₹0')}.",
        ]},
        {"title": "Top issues", "lines": [f"{i['label']}: {i['count']}" for i in d.get("issues", [])] or ["No open issues above medium severity."]},
        {"title": "AI decisions", "lines": [f"{d.get('aiDecisions', 0)} decisions applied, {d.get('aiUndone', 0)} undone by managers."]},
        {"title": "Forecast against actual", "lines": [f"Forecast {d.get('forecast', 0):.0f} parcels, actual {d.get('actual', 0)} ({_pct_err(d.get('forecast', 0), d.get('actual', 0))})."]},
        {"title": "Tomorrow", "lines": [d.get("tomorrow", "Plan not yet generated.")]},
    ]
    text = "\n\n".join(s["title"] + "\n" + "\n".join("• " + line for line in s["lines"]) for s in sections)
    return {"title": f"Daily report {d.get('branchCode', '')} {d.get('date', '')}", "sections": sections, "text": text,
            "generatedAt": datetime.now(UTC).isoformat()}


def _pct_err(f: float, a: float) -> str:
    if not a:
        return "no deliveries"
    return f"{(f - a) / a * 100:+.1f}%"
