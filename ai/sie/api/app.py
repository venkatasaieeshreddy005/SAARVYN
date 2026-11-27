"""SIE HTTP API (08 §8). Internal only: every route requires `X-SIE-Key`."""
from __future__ import annotations

import logging
from collections import defaultdict
from collections.abc import Callable
from datetime import date
from pathlib import Path
from typing import Any

import pandas as pd
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse

from sie import geo, rules, sim
from sie.config import get_settings
from sie.contracts import DispatchPlanRequest, GenericRequest, SlotPlanRequest
from sie.models import ml, predict
from sie.optim import dispatch as D
from sie.optim import shifts as SH
from sie.optim import slots as SL
from sie.orchestrator import CAPABILITIES, Run, with_fallback
from sie.orchestrator.toggles import enabled, set_disabled
from sie.registry import store
from sie.timeutil import WINDOW_IDS, window_bounds_min

log = logging.getLogger("sie")
app = FastAPI(title="SAARVYN Intelligence Engine", version="1.0.0", docs_url="/sie/docs", openapi_url="/sie/openapi.json")


@app.on_event("startup")
def _startup() -> None:
    s = store()
    if s.pull_from_hub():
        log.info("models pulled from Hugging Face Hub")
    for cap in ml.SPECS:
        s.load(cap)


@app.middleware("http")
async def toggles_mw(request: Request, call_next: Callable[[Request], Any]) -> Any:
    raw = request.headers.get("x-sie-disabled", "")
    set_disabled({c.strip() for c in raw.split(",") if c.strip()})
    return await call_next(request)


def require_key(x_sie_key: str = Header(default="")) -> None:
    if x_sie_key != get_settings().sie_key:
        raise HTTPException(status_code=401, detail="invalid SIE key")


@app.exception_handler(Exception)
async def _err(_: Request, exc: Exception) -> JSONResponse:  # pragma: no cover - last resort
    log.exception("unhandled", exc_info=exc)
    return JSONResponse(status_code=500, content={"error": {"code": "INTERNAL", "message": str(exc)}})


Auth = Depends(require_key)


# ---------------------------------------------------------------- health & lifecycle

@app.get("/sie/v1/health")
def health(_: None = Auth) -> dict[str, Any]:
    s = store()
    caps = {}
    for cid, c in CAPABILITIES.items():
        if c["kind"] == "ML":
            loaded = s.load(cid) if cid in ml.SPECS else None
            mode = "MODEL" if loaded else "FALLBACK_ONLY"
            ver = loaded[0] if loaded else None
        elif c["kind"] == "LLM":
            mode, ver = "NODE_CHAT", None
        else:
            mode, ver = "READY", c.get("version")
        if not enabled(cid):
            mode = "DISABLED"
        caps[cid] = {"name": c["name"], "kind": c["kind"], "mode": mode, "version": ver}
    # Probe OSRM once so the routing mode is current.
    geo.matrix([(17.44, 78.35), (17.46, 78.36)])
    return {"status": "ok", "routing": geo.routing_mode(), "capabilities": caps}


@app.get("/sie/v1/models")
def models(_: None = Auth) -> dict[str, Any]:
    s = store()
    return {"models": {c: s.versions(c) for c in ml.SPECS}, "champions": {c: s.champion_version(c) for c in ml.SPECS}}


@app.post("/sie/v1/models/reload")
def reload_models(_: None = Auth) -> dict[str, Any]:
    store().reload()
    return {"reloaded": True}


@app.post("/sie/v1/models/rollback")
def rollback(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    cap = getattr(body, "capability", None)
    if cap not in ml.SPECS:
        raise HTTPException(400, "unknown capability")
    try:
        version = store().rollback(cap)
    except ValueError as e:
        raise HTTPException(409, str(e)) from e
    return {"capability": cap, "champion": version}


def _load_frames(data_uri: str) -> dict[str, pd.DataFrame]:
    p = Path(data_uri)
    if (p / "training").exists():
        p = p / "training"
    frames = {f.stem: pd.read_parquet(f) for f in p.glob("*.parquet")}
    if not frames:
        raise HTTPException(400, f"no training data at {data_uri}")
    return frames


@app.post("/sie/v1/train")
def train(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    data = body.model_dump()
    caps = data.get("capabilities") or ([data["capability"]] if data.get("capability") else list(ml.SPECS))
    frames = _load_frames(data.get("dataUri", ""))
    results = []
    for c in caps:
        if c not in ml.SPECS:
            raise HTTPException(400, f"{c} is not trainable")
        try:
            results.append(ml.train_capability(c, frames, fast=bool(data.get("fast"))).as_dict())
        except Exception as e:
            log.exception("training failed")
            results.append({"capability": c, "error": str(e), "promoted": False})
    return {"results": results}


# ---------------------------------------------------------------- forecasts & predictions

@app.post("/sie/v1/forecast/demand")
def forecast_demand(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    d = body.model_dump()
    dates = d.get("dates") or [d.get("date")]
    pins = d.get("pins") or sorted({h["pin"] for h in d.get("history", [])})
    fc, ver, fb = predict.forecast_demand(d.get("branchCode", ""), d.get("history", []), pins, dates)
    run.use("AI-01", ver, fb)
    totals = {dt: {"p10": round(sum(fc[p][dt]["p10"] for p in pins), 1), "p50": round(sum(fc[p][dt]["p50"] for p in pins), 1),
                   "p90": round(sum(fc[p][dt]["p90"] for p in pins), 1)} for dt in dates}
    first = dates[0]
    return run.envelope({"byPin": fc, "totals": totals},
                        f"Expected {totals[first]['p50']:.0f} parcels on {first} (P10 {totals[first]['p10']:.0f}, P90 {totals[first]['p90']:.0f}).")


@app.post("/sie/v1/predict/service-time")
def predict_service(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    stops = body.model_dump().get("stops", [])
    mins, ver, fb = predict.service_minutes(stops)
    run.use("AI-02", ver, fb)
    return run.envelope({"minutes": mins}, f"Average {sum(mins) / max(1, len(mins)):.1f} minutes at the door.")


@app.post("/sie/v1/predict/travel-time")
def predict_travel(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    d = body.model_dump()
    on = date.fromisoformat(d["date"]) if d.get("date") else date.today()
    legs = d.get("legs", [])
    out = []
    pts_fallback = False
    for leg in legs:
        a, b = (leg["from"]["lat"], leg["from"]["lng"]), (leg["to"]["lat"], leg["to"]["lng"])
        mins, kms, fbm = geo.matrix([a, b], leg.get("vehicle", "BIKE"))
        pts_fallback = pts_fallback or fbm
        out.append({"osrm_min": mins[0][1], "km": kms[0][1], "hour": leg.get("hour", 12)})
    mult, ver, fb = predict.travel_multiplier(out, on)
    run.use("AI-03", ver, fb)
    if pts_fallback:
        run.versions["routing"] = "haversine"
    res = [round(o["osrm_min"] * m, 2) for o, m in zip(out, mult)]
    return run.envelope({"minutes": res, "multipliers": mult}, "Travel minutes corrected for hour, weekday and season.")


@app.post("/sie/v1/predict/failure-risk")
def predict_risk(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    d = body.model_dump()
    on = date.fromisoformat(d["date"]) if d.get("date") else date.today()
    res, ver, fb = predict.failure_risk(d.get("items", []), on)
    run.use("AI-04", ver, fb)
    high = sum(1 for r in res if r["prob"] > 0.15)
    return run.envelope({"items": res}, f"{high} of {len(res)} parcels have elevated failure risk.")


@app.post("/sie/v1/predict/no-show")
def predict_noshow(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    d = body.model_dump()
    res, ver, fb = predict.no_show(d.get("agents", []), date.fromisoformat(d["date"]))
    run.use("AI-05", ver, fb)
    return run.envelope({"agents": res, "expectedAbsent": round(sum(r["prob"] for r in res), 2)},
                        f"{sum(r['prob'] for r in res):.1f} agents expected absent.")


@app.post("/sie/v1/predict/returns")
def predict_returns(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    d = body.model_dump()
    start = date.fromisoformat(d.get("start") or date.today().isoformat())
    pins = d.get("pins") or sorted({h["pin"] for h in d.get("history", [])})
    res, ver, fb = predict.returns_forecast(d.get("history", []), pins, start, d.get("days", 7))
    run.use("AI-06", ver, fb)
    total = sum(e["expected"] for v in res.values() for e in v)
    return run.envelope({"byPin": res, "total": round(total, 1)}, f"About {total:.0f} return pickups expected over the next {d.get('days', 7)} days.")


@app.post("/sie/v1/workforce")
def workforce(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    d = body.model_dump()
    day = date.fromisoformat(d["date"])
    ns, ver, fb = predict.no_show(d.get("agents", []), day)
    run.use("AI-05", ver, fb)
    stops = d.get("expectedStops", 0)
    mins, sver, sfb = predict.service_minutes([{"cls": "S", "units": 1}] * min(1, stops))
    run.use("AI-02", sver, sfb)
    per_stop = (mins[0] if mins else 6.0) + d.get("travelPerStop", 9.0)
    res = predict.workforce(stops * per_stop, d.get("shiftMinutes", 570), [r["prob"] for r in ns], len(d.get("agents", [])))
    return run.envelope(res, res["recommendation"])


# ---------------------------------------------------------------- slots

@app.post("/sie/v1/slots/plan")
def slots_plan(req: SlotPlanRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    pins = sorted({p.pin for p in req.parcels} | {pp.pin for pp in req.pins})
    fc, fver, ffb = predict.forecast_demand(req.branchCode, [h.model_dump() for h in req.history], pins, [req.planDate])
    run.use("AI-01", fver, ffb)
    forecast = {p: fc[p][req.planDate]["p50"] for p in pins} if req.history else None
    # AI-05 no show probabilities for the rostered agents.
    ns, nver, nfb = predict.no_show([a.model_dump() for a in req.agents], date.fromisoformat(req.planDate))
    run.use("AI-05", nver, nfb)
    probs = {r["id"]: r["prob"] for r in ns}
    for a in req.agents:
        a.noShowProb = probs.get(a.id, a.noShowProb)
    demand = SL.pin_demand_units(req, forecast)
    svc, sver, sfb = predict.service_minutes([{"cls": p.cls, "units": p.units, "cod": p.codAmount > 0} for p in req.parcels] or [{"cls": "S"}])
    run.use("AI-02", sver, sfb)
    # Average travel between consecutive stops in a PIN cluster (AI-03 corrected).
    travel_avg = 8.0
    if len(req.parcels) >= 2:
        sample = req.parcels[:40]
        mins, _kms, _fb = geo.matrix([(p.lat, p.lng) for p in sample])
        near = [min(v for j, v in enumerate(row) if j != i) for i, row in enumerate(mins)]
        mult, tver, tfb = predict.travel_multiplier([{"osrm_min": max(0.5, n), "km": max(0.3, n / 2), "hour": 14} for n in near[:20]],
                                                    date.fromisoformat(req.planDate))
        run.use("AI-03", tver, tfb)
        travel_avg = max(4.0, sum(n * m for n, m in zip(near, mult)) / max(1, len(mult)) + 3.0)
    mpu = SL.minutes_per_unit(req, sum(svc) / max(1, len(svc)), travel_avg)
    fbcap = SL.fallback_capacity(req, demand)
    cap = with_fallback(run, "AI-07", lambda: SL.solve_cpsat(req, demand, fbcap, mpu, 20.0), lambda: fbcap)
    summary = SL.plan_summary(req, cap, demand, mpu)
    # AI-10 consolidation and AI-11 warehouse load inside the plan.
    groups = rules.consolidate([{"id": p.id, "customerId": p.customerId, "date": req.planDate, "optIn": bool(p.combineGroupId) or True,
                                 "lat": p.lat, "lng": p.lng, "window": p.window} for p in req.parcels if p.customerId])
    run.use("AI-10", None, False)
    units_now = sum(p.units for p in req.parcels if p.status != "MANIFESTED")
    inbound: dict[int, float] = defaultdict(float)
    for p in req.parcels:
        if p.status == "MANIFESTED":
            inbound[19] += p.units * (p.arrivalProb or 0.8)
    wl = rules.warehouse_load(req.warehouseCapacity, inbound, {}, units_now)
    run.use("AI-11", None, False)
    expected_absent = sum(probs.values())
    forecast_parcels = sum(demand.values()) / SL.UNITS_FACTOR
    capacity = [{"window": w, "pin": p, "units": u} for (w, p), u in sorted(cap.items())]
    fallback_capacity = [{"window": w, "pin": p, "units": u} for (w, p), u in sorted(fbcap.items())]
    decision = {"capacity": capacity, "fallbackCapacity": fallback_capacity, "forecastParcels": round(forecast_parcels, 1), "expectedAbsent": round(expected_absent, 2),
                "combineGroups": [{"groupId": g["groupId"], "parcelIds": g["parcelIds"]} for g in groups if g["kind"] == "CUSTOMER"],
                "warehouseLoad": {"peakUnits": wl["peakUnits"], "capacityUnits": wl["capacityUnits"], "peakPct": wl["peakPct"]}, **summary}
    tight = [w for w in summary["warnings"] if w["code"] == "WINDOW_TIGHT"]
    expl = (f"{summary['agentMinutesAvailable'] / 60:.1f} agent hours available against {summary['agentMinutesNeeded'] / 60:.1f} needed "
            f"for about {forecast_parcels:.0f} parcels. {expected_absent:.1f} agents expected absent.")
    if tight:
        expl += f" {tight[0]['window']} is tight at {tight[0]['load'] * 100:.0f}% load."
    return run.envelope(decision, expl)


@app.post("/sie/v1/slots/auto-assign")
def slots_auto_assign(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    """22:00 window choice: rank windows by customer preference profile, predicted success and remaining capacity."""
    run = Run()
    d = body.model_dump()
    day = date.fromisoformat(d["date"])
    # Slots are per delivery zone: "slotKey" is the zone code (older callers send the PIN code instead).
    slots = {(s["window"], s.get("slotKey", s.get("pin"))): s["capacityUnits"] - s["reservedUnits"] for s in d.get("slots", [])}
    out = []
    for p in d.get("parcels", []):
        options = []
        items = [{**p, "window": w} for w in WINDOW_IDS]
        risks, ver, fb = predict.failure_risk(items, day, explain=False)
        run.use("AI-04", ver, fb)
        for w, r in zip(WINDOW_IDS, risks):
            free = slots.get((w, p.get("slotKey", p["pin"])), 0)
            if free < p.get("units", 1):
                continue
            pref = p.get("prefWindows") or []
            pref_score = (len(pref) - pref.index(w)) / max(1, len(pref)) if w in pref else 0.0
            score = 0.5 * pref_score + 0.35 * (1 - r["prob"]) + 0.15 * min(1.0, free / 20)
            options.append((score, w, r["prob"]))
        if not options:
            out.append({"parcelId": p["id"], "window": None, "reason": "No window with capacity"})
            continue
        score, w, prob = max(options)
        slots[(w, p.get("slotKey", p["pin"]))] -= p.get("units", 1)
        out.append({"parcelId": p["id"], "window": w, "score": round(score, 3), "failureRisk": prob})
    chosen = sum(1 for o in out if o["window"])
    return run.envelope({"assignments": out}, f"Picked windows for {chosen} of {len(out)} parcels using preferences, success risk and capacity.")


@app.post("/sie/v1/consolidate")
def consolidate(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    groups = rules.consolidate(body.model_dump().get("parcels", []))
    run.use("AI-10", None, False)
    return run.envelope({"groups": groups, "stopsSaved": sum(g["stopsSaved"] for g in groups)}, f"{len(groups)} groups save {sum(g['stopsSaved'] for g in groups)} stops.")


@app.post("/sie/v1/warehouse/load")
def warehouse_load(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    d = body.model_dump()
    res = rules.warehouse_load(d.get("capacityUnits", 1200), {int(k): v for k, v in d.get("inboundByHour", {}).items()},
                               {int(k): v for k, v in d.get("outboundByHour", {}).items()}, d.get("startUnits", 0))
    run.use("AI-11", None, False)
    return run.envelope(res, f"Peak {res['peakUnits']:.0f} units at {res['peakHour']}:00 ({res['peakPct'] * 100:.0f}% of capacity).")


# ---------------------------------------------------------------- dispatch & routes

def _dispatch(req: DispatchPlanRequest, run: Run) -> dict[str, Any]:
    use_opt = enabled("AI-08") and enabled("AI-09")
    decision, fb, sver = D.plan(req, use_optimiser=use_opt)
    run.use("AI-02", sver, sver is None)
    if fb or not use_opt:
        run.use("AI-08", None, True)
        run.use("AI-09", None, True)
    else:
        run.use("AI-08", None, False)
        run.use("AI-09", None, False)
    if any(p.kind == "PICKUP" for p in req.parcels):
        run.use("AI-12", None, not use_opt or fb)
    if geo.routing_mode() == "fallback":
        run.versions["routing"] = "haversine"
    return decision


@app.post("/sie/v1/dispatch/plan")
def dispatch_plan(req: DispatchPlanRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    decision = _dispatch(req, run)
    n = len(decision["assignments"])
    km = D.total_distance(decision)
    expl = f"{n} parcels on {len(decision['agentSummaries'])} agents, {km:.0f} km in total."
    if decision["unassigned"]:
        expl += f" {len(decision['unassigned'])} parcels could not be placed."
    if decision["agentSummaries"]:
        expl += " " + " ".join(s["text"] + "." for s in decision["agentSummaries"][:3])
    return run.envelope(decision, expl)


@app.post("/sie/v1/routes/recompute")
def routes_recompute(req: DispatchPlanRequest, _: None = Auth) -> dict[str, Any]:
    req.mode = "RECOMPUTE"
    run = Run()
    decision = _dispatch(req, run)
    return run.envelope(decision, f"Recomputed routes for {len({r['agentId'] for r in decision['routes']})} agents.")


@app.post("/sie/v1/dispatch/rebalance")
def dispatch_rebalance(req: DispatchPlanRequest, _: None = Auth) -> dict[str, Any]:
    req.mode = "REBALANCE"
    run = Run()
    before: dict[str, int] = defaultdict(int)
    for f in req.fixed:
        before[f["agentId"]] += 1
    current = {f["parcelId"]: f["agentId"] for f in req.fixed}
    req.fixed = [f for f in req.fixed if f.get("locked") == "true"]
    decision = _dispatch(req, run)
    moves = [{"parcelId": a["parcelId"], "fromAgentId": current.get(a["parcelId"]), "toAgentId": a["agentId"]}
             for a in decision["assignments"] if current.get(a["parcelId"]) and current.get(a["parcelId"]) != a["agentId"]]
    decision["moves"] = moves
    return run.envelope(decision, f"Workload balancer suggests moving {len(moves)} parcels to even out utilisation.")


# ---------------------------------------------------------------- risk, shifts, anomalies

@app.post("/sie/v1/risk/check")
def risk_check(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    d = body.model_dump()
    day = date.fromisoformat(d.get("date") or date.today().isoformat())
    stops = d.get("stops", [])
    risks, ver, fb = predict.failure_risk([{**s, "id": s["id"]} for s in stops], day, explain=False)
    run.use("AI-04", ver, fb)
    rmap = {r["id"]: r["prob"] for r in risks}
    now = d.get("nowMin", 600)
    proj = []
    for s in stops:
        ws, we = window_bounds_min(s["window"])
        eta = s.get("etaMin", now)
        if s.get("agentPosition") and s.get("lat") is not None:
            t, tfb = predict.travel_minutes((s["agentPosition"]["lat"], s["agentPosition"]["lng"]), (s["lat"], s["lng"]), int(now // 60), on=day)
            run.use("AI-03", None if tfb else "model", tfb)
            eta = max(eta, now + t + s.get("stopsBefore", 0) * 12)
        proj.append({**s, "windowEnd": we, "etaMin": eta, "failProb": rmap.get(s["id"], 0.05)})
    res = rules.sla_risk(proj, now)
    run.use("AI-19", None, False)
    swaps = rules.suggest_swaps(res["atRisk"], d.get("agents", []))
    for r in res["atRisk"]:
        r["recommendation"] = rules.recommend_exception({"type": "VEHICLE_BREAKDOWN" if r["slackMin"] < -30 else "CUSTOMER_UNAVAILABLE", "risk": r["riskProb"], "prefWindows": r.get("prefWindows")})
    run.use("AI-22", None, False)
    crisis = rules.crisis_prediction(d.get("branches", [])) if d.get("branches") else []
    return run.envelope({"atRisk": res["atRisk"], "swaps": swaps, "crisis": crisis},
                        f"{len(res['atRisk'])} stops at risk of missing their window; {len(swaps)} swaps suggested.")


@app.post("/sie/v1/shifts/suggest")
def shifts_suggest(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    d = body.model_dump()
    res = with_fallback(run, "AI-13", lambda: SH.suggest(d["agents"], d["weekStart"], d.get("demand", {}), d.get("leave", {})),
                        lambda: SH.copy_last_week(d.get("lastWeek", []), d["weekStart"], d.get("leave", {})))
    evenings: dict[str, int] = defaultdict(int)
    for s in res:
        if s["template"] == "EVENING":
            evenings[s["agentId"]] += 1
    return run.envelope({"shifts": res}, f"{len(res)} shifts for the week; evening shifts per agent range {min(evenings.values(), default=0)} to {max(evenings.values(), default=0)}.")


@app.post("/sie/v1/anomalies")
def anomalies(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    res, ver, fb = predict.anomalies(body.model_dump().get("agentDays", []))
    run.use("AI-18", ver, fb)
    return run.envelope({"anomalies": res}, f"{len(res)} agent days flagged.")


# ---------------------------------------------------------------- intelligence & reports

@app.post("/sie/v1/branch/health")
def branch_health(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    res = rules.branch_health(body.model_dump().get("branches", []))
    run.use("AI-16", None, False)
    top = res[0] if res else None
    return run.envelope({"ranking": res}, f"{top['code']} leads with {top['score']}." if top else "No branches.")


@app.post("/sie/v1/cost/insights")
def cost_insights(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    res = rules.cost_insights(body.model_dump())
    run.use("AI-17", None, False)
    return run.envelope({"recommendations": res, "monthlySavingPaise": sum(r["monthlySavingPaise"] for r in res)}, f"{len(res)} cost drivers found.")


@app.post("/sie/v1/whatif")
def whatif(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    d = body.model_dump()
    res = sim.simulate(d, runs=int(d.get("runs", 50)), seed=int(d.get("seed", 2026)))
    run.use("AI-20", None, False)
    return run.envelope(res, f"Expected on time rate {res['expectedOnTimeRate']['mean'] * 100:.1f}% (P90 {res['expectedOnTimeRate']['p90'] * 100:.1f}%), "
                             f"{res['lateStops']['mean']:.0f} late stops, {res['recommendedAgents']} agents recommended.")


@app.post("/sie/v1/exceptions/recommend")
def exceptions(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    items = body.model_dump().get("items", [])
    res = [{"id": i.get("id"), **rules.recommend_exception(i)} for i in items]
    run.use("AI-22", None, False)
    return run.envelope({"items": res}, f"{len(res)} recommendations.")


@app.post("/sie/v1/returns/recommend")
def returns_recommend(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    res = rules.recommend_return(body.model_dump())
    run.use("AI-23", None, False)
    return run.envelope(res, res["recommendations"][0]["text"])


@app.post("/sie/v1/partners/monitor")
def partners_monitor(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    res = rules.partner_monitor(body.model_dump().get("partners", []))
    run.use("AI-24", None, False)
    bad = [r for r in res if r["status"] != "OK"]
    return run.envelope({"partners": res}, f"{len(bad)} partner integrations need attention." if bad else "All partner integrations healthy.")


@app.post("/sie/v1/reports/daily")
def reports_daily(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    res = rules.daily_report(body.model_dump())
    run.use("AI-25", None, False)
    return run.envelope(res, res["title"])


@app.post("/sie/v1/support/classify")
def support_classify(body: GenericRequest, _: None = Auth) -> dict[str, Any]:
    run = Run()
    d = body.model_dump()
    res = rules.classify_ticket(d.get("text", ""))
    res["draft"] = rules.draft_reply(res["category"], d.get("customerName", "there"), d.get("timeline", []))
    run.use("AI-21", None, False)
    return run.envelope(res, f"Looks like {res['category'].lower().replace('_', ' ')} with {res['priority'].lower()} priority.")

