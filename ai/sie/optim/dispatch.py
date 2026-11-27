"""AI-08 agent assignment (CP-SAT), AI-09 VRPTW routing with depot reloads (OR-Tools Routing), AI-12 pickups in the same
model, and the rule based fallback (cluster by PIN, round robin by remaining capacity, nearest neighbour)."""
from __future__ import annotations

import time
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from sie.contracts import DispatchPlanRequest, SnapshotAgent, SnapshotParcel
from sie.geo import haversine_km, matrix, route_geometry
from sie.models.predict import service_minutes
from sie.timeutil import WINDOW_IDS, hm_to_min, iso_utc, ist_dt, min_to_hm, window_bounds_min


@dataclass
class Stop:
    key: str
    parcels: list[SnapshotParcel]
    lat: float
    lng: float
    window: str
    units: int
    large: int
    kind: str
    service: float = 6.0
    parcel_ids: list[str] = field(default_factory=list)


def build_stops(parcels: list[SnapshotParcel]) -> list[Stop]:
    """Combined deliveries (same combine group) and exchanges (pickup linked to a delivery) share one stop."""
    groups: dict[str, list[SnapshotParcel]] = defaultdict(list)
    for p in parcels:
        key = p.combineGroupId or p.linkedParcelId or p.id
        if p.kind == "DELIVERY" and any(q.linkedParcelId == p.id for q in parcels):
            key = p.id
        groups[key].append(p)
    stops = []
    for key, ps in groups.items():
        w = next((p.window for p in ps if p.window), None) or "W2"
        stops.append(Stop(key=key, parcels=ps, lat=ps[0].lat, lng=ps[0].lng, window=w,
                          units=sum(p.units for p in ps), large=sum(1 for p in ps if p.cls == "L"),
                          kind="PICKUP" if all(p.kind == "PICKUP" for p in ps) else "DELIVERY", parcel_ids=[p.id for p in ps]))
    return stops


def predict_service(stops: list[Stop]) -> tuple[str | None, bool]:
    payload = [{"cls": max((p.cls for p in s.parcels), key=lambda c: "SML".index(c)), "units": s.units, "cod": any(p.codAmount > 0 for p in s.parcels),
                "fragile": any(p.fragile for p in s.parcels), "window": s.window, "parcelIds": s.parcel_ids,
                "custDeliveries": 0 if any(p.firstTimeCustomer for p in s.parcels) else 3} for s in stops]
    mins, version, fb = service_minutes(payload)
    for s, m in zip(stops, mins):
        s.service = m
    return version, fb


# Agents may work from 60 minutes before their shift until 60 minutes after it.
SHIFT_BUFFER_MIN = 60


def agent_available(a: SnapshotAgent, window: str) -> bool:
    s, e = hm_to_min(a.shift[0]), hm_to_min(a.shift[1])
    ws, we = window_bounds_min(window)
    return min(e + SHIFT_BUFFER_MIN, we) - max(s - SHIFT_BUFFER_MIN, ws) >= 45


def anchor(a: SnapshotAgent, depot: tuple[float, float]) -> tuple[float, float]:
    if a.position:
        return (a.position.lat, a.position.lng)
    if a.homeBase:
        return (a.homeBase.lat, a.homeBase.lng)
    return depot


# ---------------------------------------------------------------- AI-08 assignment

def cluster_centres(stops: list[Stop], agents: list[SnapshotAgent], depot: tuple[float, float]) -> list[tuple[float, float]]:
    import numpy as np
    from scipy.optimize import linear_sum_assignment
    from sklearn.cluster import KMeans

    k = len(agents)
    if not stops or k == 0:
        return [anchor(a, depot) for a in agents]
    pts = np.array([[s.lat, s.lng] for s in stops])
    n_clusters = min(k, len(stops))
    km = KMeans(n_clusters=n_clusters, n_init=5, random_state=2026).fit(pts)
    cents = [tuple(c) for c in km.cluster_centers_]
    while len(cents) < k:
        cents.append(depot)
    cost = np.array([[haversine_km(anchor(a, depot), c) for c in cents] for a in agents])
    rows, cols = linear_sum_assignment(cost)
    out: list[tuple[float, float]] = [depot] * k
    for r, c in zip(rows, cols):
        out[r] = (float(cents[c][0]), float(cents[c][1]))
    return out


def assign_cpsat(req: DispatchPlanRequest, stops: list[Stop], time_limit: float, fairness_weight: int = 30) -> dict[str, str]:
    from ortools.sat.python import cp_model

    depot = (req.depot.lat, req.depot.lng)
    agents = req.agents
    fixed = {f["parcelId"]: f["agentId"] for f in req.fixed}
    m = cp_model.CpModel()
    x: dict[tuple[int, int], Any] = {}
    for i, s in enumerate(stops):
        fixed_agent = next((fixed[p] for p in s.parcel_ids if p in fixed), None)
        allowed = []
        for j, a in enumerate(agents):
            if fixed_agent and a.id != fixed_agent:
                continue
            if not agent_available(a, s.window):
                continue
            if s.large and a.vehicle == "BIKE" and not a.allowsLarge:
                continue
            x[(i, j)] = m.new_bool_var(f"x{i}_{j}")
            allowed.append(x[(i, j)])
        if allowed:
            m.add(sum(allowed) <= 1)
    # Each stop assigned if possible (soft): reward assignment strongly.
    for j, a in enumerate(agents):
        m.add(sum(v for (i, jj), v in x.items() if jj == j) <= a.maxStops)
        # Time feasibility: stop minutes (service + ~9 min travel) fit inside the shift (plus buffer) and inside each window.
        s0, e0 = hm_to_min(a.shift[0]), hm_to_min(a.shift[1])
        m.add(sum(int(stops[i].service + 9) * v for (i, jj), v in x.items() if jj == j) <= (e0 + SHIFT_BUFFER_MIN - (s0 - SHIFT_BUFFER_MIN)))
        for w in WINDOW_IDS:
            ws, we = window_bounds_min(w)
            overlap = max(0, min(e0 + SHIFT_BUFFER_MIN, we) - max(s0 - SHIFT_BUFFER_MIN, ws))
            m.add(sum(int(stops[i].service + 9) * v for (i, jj), v in x.items() if jj == j and stops[i].window == w) <= overlap + 20)
        for w in WINDOW_IDS:
            m.add(sum(stops[i].units * v for (i, jj), v in x.items() if jj == j and stops[i].window == w) <= a.capacityUnits)
            if a.vehicle == "BIKE":
                m.add(sum(stops[i].large * v for (i, jj), v in x.items() if jj == j and stops[i].window == w) <= 2)
    # Clustering pre step (08 AI-08): k-means on stop coordinates, clusters matched to agents by anchor distance,
    # then the cost of a stop for an agent is its distance to that agent's cluster centre.
    centres = cluster_centres(stops, agents, depot)
    cost = []
    for (i, j), v in x.items():
        s = stops[i]
        d = haversine_km(centres[j], (s.lat, s.lng))
        cost.append(int(d * 10) * v)
    max_load = m.new_int_var(0, 100000, "maxload")
    min_load = m.new_int_var(0, 100000, "minload")
    for j, a in enumerate(agents):
        # Utilisation in per mille of the agent's shift, so fairness compares agents with different shifts.
        shift = max(60, hm_to_min(a.shift[1]) - hm_to_min(a.shift[0]))
        lv = m.new_int_var(0, 100000, f"load{j}")
        work = sum(int((stops[i].service + 8) * 1000) * v for (i, jj), v in x.items() if jj == j)
        m.add(lv * shift <= work)
        m.add(work <= lv * shift + shift - 1)
        m.add(max_load >= lv)
        m.add(min_load <= lv)
    m.maximize(1000 * sum(x.values()) - sum(cost) - fairness_weight * (max_load - min_load))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = time_limit
    solver.parameters.num_workers = 4
    solver.parameters.random_seed = 2026
    status = solver.solve(m)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        raise RuntimeError("assignment infeasible")
    out = {}
    for (i, j), v in x.items():
        if solver.value(v):
            out[stops[i].key] = agents[j].id
    return out


def assign_fallback(req: DispatchPlanRequest, stops: list[Stop]) -> dict[str, str]:
    """Cluster by PIN, round robin by remaining capacity."""
    fixed = {f["parcelId"]: f["agentId"] for f in req.fixed}
    remaining_stops = {a.id: a.maxStops for a in req.agents}
    units = {(a.id, w): a.capacityUnits for a in req.agents for w in WINDOW_IDS}
    large = {(a.id, w): 0 for a in req.agents for w in WINDOW_IDS}
    by_pin: dict[str, list[Stop]] = defaultdict(list)
    for s in stops:
        by_pin[s.parcels[0].pin].append(s)
    out: dict[str, str] = {}
    order = sorted(by_pin, key=lambda p: -len(by_pin[p]))
    for pin in order:
        for s in sorted(by_pin[pin], key=lambda s: WINDOW_IDS.index(s.window)):
            fixed_agent = next((fixed[p] for p in s.parcel_ids if p in fixed), None)
            cands = [a for a in req.agents if (not fixed_agent or a.id == fixed_agent) and agent_available(a, s.window)
                     and remaining_stops[a.id] > 0 and units[(a.id, s.window)] >= s.units
                     and not (s.large and a.vehicle == "BIKE" and (not a.allowsLarge or large[(a.id, s.window)] + s.large > 2))]
            if not cands:
                continue
            # Prefer the agent already serving this PIN, then the one with most remaining capacity.
            serving = {out[x.key] for x in by_pin[pin] if x.key in out}
            a = max(cands, key=lambda a: (a.id in serving, remaining_stops[a.id]))
            out[s.key] = a.id
            remaining_stops[a.id] -= 1
            units[(a.id, s.window)] -= s.units
            large[(a.id, s.window)] += s.large
    return out


# ---------------------------------------------------------------- AI-09 routing

def split_runs(stops: list[Stop], capacity: int, max_large: int | None = None) -> list[list[Stop]]:
    """Runs in window order; a new run starts (depot reload) when vehicle capacity or, for bikes, the 2 large
    parcels per run limit (BR-09) would be exceeded."""
    runs: list[list[Stop]] = [[]]
    load = 0
    large = 0
    for s in sorted(stops, key=lambda s: WINDOW_IDS.index(s.window)):
        if runs[-1] and (load + s.units > capacity or (max_large is not None and large + s.large > max_large)):
            runs.append([])
            load = 0
            large = 0
        runs[-1].append(s)
        load += s.units
        large += s.large
    return [r for r in runs if r]


# Route cost: rupees per km by vehicle plus rupees per minute of the agent's time (paise). The manager can change these.
DEFAULT_COSTS = {"bikePerKmPaise": 300, "vanPerKmPaise": 800, "perMinutePaise": 200}


def leg_matrices(run: list[Stop], depot: tuple[float, float], vehicle: str, day: str) -> tuple[list[list[float]], list[list[float]], str | None]:
    """Directed minutes and km between the depot (node 0) and every stop. Road distance comes from OSRM when it runs,
    otherwise a road factor on straight lines. Minutes then come from the trained travel time model (AI-03), leg by
    leg, for the hour of arrival and the destination area, so A to B and B to A can differ (one ways, congestion near
    the destination). Returns (minutes, km, model version or None when the model is not available)."""
    from datetime import date as _date

    from sie.models.predict import travel_multiplier

    pts = [depot] + [(s.lat, s.lng) for s in run]
    mins0, kms, fallback = matrix(pts, vehicle)
    n = len(pts)
    legs: list[dict[str, Any]] = []
    cells: list[tuple[int, int]] = []
    for i in range(n):
        for j in range(n):
            if i == j:
                continue
            dest = run[j - 1] if j > 0 else None
            hour = int(window_bounds_min(dest.window)[0] // 60) if dest else 18
            zone_pair = int(dest.parcels[0].pin) % 97 if dest and str(dest.parcels[0].pin).isdigit() else 0
            free = kms[i][j] / 30 * 60 if fallback else mins0[i][j]
            legs.append({"hour": hour, "osrm_min": free, "km": kms[i][j], "zone_pair": zone_pair})
            cells.append((i, j))
    try:
        mults, version, fb = travel_multiplier(legs, _date.fromisoformat(day))
    except Exception:
        mults, version, fb = [], None, True
    if fb or not mults:
        return mins0, kms, None
    mins = [[0.0] * n for _ in range(n)]
    van = 1.15 if vehicle == "VAN" else 1.0
    for (i, j), leg, m in zip(cells, legs, mults):
        mins[i][j] = leg["osrm_min"] * m * van
    return mins, kms, version


def cost_matrix(mins: list[list[float]], kms: list[list[float]], vehicle: str, costs: dict[str, int]) -> list[list[int]]:
    per_km = costs["vanPerKmPaise"] if vehicle == "VAN" else costs["bikePerKmPaise"]
    return [[int(round(kms[i][j] * per_km + mins[i][j] * costs["perMinutePaise"])) for j in range(len(kms))] for i in range(len(kms))]


def _route_run_ortools(run: list[Stop], mins: list[list[float]], cost: list[list[int]], start_min: float, limit: float) -> tuple[list[int], list[float]]:
    """Cheapest order (OR-Tools routing, guided local search): the arc cost is money (distance and time), customer
    windows are kept through the time dimension (a late stop costs a heavy penalty)."""
    from ortools.constraint_solver import pywrapcp, routing_enums_pb2

    n = len(run) + 1
    mgr = pywrapcp.RoutingIndexManager(n, 1, 0)
    routing = pywrapcp.RoutingModel(mgr)
    service = [0.0] + [s.service for s in run]

    # Matrices are handed to the C++ solver once, so no Python runs inside the search loop (much faster than callbacks).
    tcb = routing.RegisterTransitMatrix([[int(round(mins[a][b] + service[a])) for b in range(n)] for a in range(n)])
    ccb = routing.RegisterTransitMatrix([[int(cost[a][b]) for b in range(n)] for a in range(n)])
    routing.SetArcCostEvaluatorOfAllVehicles(ccb)
    routing.AddDimension(tcb, 600, 24 * 60, False, "Time")
    td = routing.GetDimensionOrDie("Time")
    td.CumulVar(routing.Start(0)).SetRange(int(start_min), int(start_min) + 240)
    for k, s in enumerate(run, start=1):
        ws, we = window_bounds_min(s.window)
        idx = mgr.NodeToIndex(k)
        td.CumulVar(idx).SetMin(ws)
        # Each minute past the window costs more than ₹1 of driving, so windows win over saving a few metres.
        td.SetCumulVarSoftUpperBound(idx, we - int(s.service), 2000)
    params = pywrapcp.DefaultRoutingSearchParameters()
    params.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
    params.local_search_metaheuristic = routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    params.time_limit.FromMilliseconds(int(max(300, limit * 1000)))
    sol = routing.SolveWithParameters(params)
    if sol is None:
        raise RuntimeError("routing failed")
    order, arrivals = [], []
    idx = routing.Start(0)
    while not routing.IsEnd(idx):
        node = mgr.IndexToNode(idx)
        if node != 0:
            order.append(node - 1)
            arrivals.append(float(sol.Value(td.CumulVar(idx))))
        idx = sol.Value(routing.NextVar(idx))
    return order, arrivals


def _route_run_nn(run: list[Stop], mins: list[list[float]], cost: list[list[int]], start_min: float) -> tuple[list[int], list[float]]:
    """Baseline: nearest (cheapest next leg) first within each window, windows in order."""
    order: list[int] = []
    arrivals: list[float] = []
    cur, clock = 0, start_min
    for w in WINDOW_IDS:
        todo = [k for k, s in enumerate(run) if s.window == w]
        while todo:
            nxt = min(todo, key=lambda k: cost[cur][k + 1])
            todo.remove(nxt)
            clock = max(clock + mins[cur][nxt + 1], window_bounds_min(w)[0])
            order.append(nxt)
            arrivals.append(clock)
            clock += run[nxt].service
            cur = nxt + 1
    return order, arrivals


def order_stats(run: list[Stop], order: list[int], arrivals: list[float], mins: list[list[float]], kms: list[list[float]],
                cost: list[list[int]], start: float) -> dict[str, float]:
    """Distance, minutes, money (including the drive back to the warehouse) and minutes late for one order."""
    nodes = [0] + [k + 1 for k in order] + [0]
    km = sum(kms[a][b] for a, b in zip(nodes, nodes[1:]))
    money = sum(cost[a][b] for a, b in zip(nodes, nodes[1:]))
    end = (arrivals[-1] + run[order[-1]].service + mins[order[-1] + 1][0]) if order else start
    late = sum(max(0.0, a + run[k].service - window_bounds_min(run[k].window)[1]) for k, a in zip(order, arrivals))
    return {"km": km, "minutes": end - start, "cost": money, "end": end, "lateMin": late}


def route_agent(agent: SnapshotAgent, stops: list[Stop], depot: tuple[float, float], day: str, use_or: bool, limit: float,
                costs: dict[str, int] | None = None) -> list[dict[str, Any]]:
    costs = {**DEFAULT_COSTS, **(costs or {})}
    runs = split_runs(stops, agent.capacityUnits, 2 if agent.vehicle == "BIKE" else None)
    out = []
    clock_free = float(hm_to_min(agent.shift[0]))
    if agent.startAfter:
        clock_free = max(clock_free, float(hm_to_min(agent.startAfter)))
    for rn, run in enumerate(runs, start=1):
        first_ws = min(window_bounds_min(s.window)[0] for s in run)
        start = max(clock_free, first_ws - 45)
        mins, kms, tver = leg_matrices(run, depot, agent.vehicle, day)
        cost = cost_matrix(mins, kms, agent.vehicle, costs)
        base_order, base_arr = _route_run_nn(run, mins, cost, start)
        base = order_stats(run, base_order, base_arr, mins, kms, cost, start)
        order, arr = base_order, base_arr
        if use_or:
            try:
                order, arr = _route_run_ortools(run, mins, cost, start, limit)
            except Exception:
                order, arr = base_order, base_arr
        best = order_stats(run, order, arr, mins, kms, cost, start)
        # Keep the optimiser's order only if it is not worse than the baseline (fewer late minutes, then cheaper).
        if (best["lateMin"], best["cost"]) > (base["lateMin"], base["cost"]):
            order, arr, best = base_order, base_arr, base
        pts = [depot] + [(run[k].lat, run[k].lng) for k in order]
        stops_out = []
        for seq, (k, a) in enumerate(zip(order, arr), start=1):
            s = run[k]
            stops_out.append({"seq": seq, "kind": s.kind, "parcelIds": s.parcel_ids, "lat": s.lat, "lng": s.lng, "window": s.window,
                              "etaStart": iso_utc(ist_dt(day, a)), "etaEnd": iso_utc(ist_dt(day, a + max(10.0, s.service + 5))),
                              "serviceMinutes": round(s.service, 1)})
        clock_free = best["end"]
        saving = 0.0 if base["cost"] <= 0 else max(0.0, (base["cost"] - best["cost"]) / base["cost"] * 100)
        out.append({"agentId": agent.id, "run": rn, "stops": stops_out, "distanceKm": round(best["km"], 2),
                    "durationMin": round(best["minutes"], 1), "costPaise": int(best["cost"]),
                    "baselineCostPaise": int(base["cost"]), "baselineDistanceKm": round(base["km"], 2),
                    "savingPct": round(saving, 1), "travelModel": tver,
                    "lateMin": round(best["lateMin"], 1), "baselineLateMin": round(base["lateMin"], 1),
                    "geometry": route_geometry(pts + [depot]), "finish": min_to_hm(best["end"])})
    return out


def plan(req: DispatchPlanRequest, use_optimiser: bool = True) -> tuple[dict[str, Any], bool, str | None]:
    """Returns (decision, used_fallback, service model version)."""
    t0 = time.perf_counter()
    depot = (req.depot.lat, req.depot.lng)
    stops = build_stops(req.parcels)
    svc_version, _ = predict_service(stops)
    fallback = False
    if req.mode == "RECOMPUTE":
        fixed = {f["parcelId"]: f["agentId"] for f in req.fixed}
        mapping = {s.key: fixed[s.parcel_ids[0]] for s in stops if s.parcel_ids[0] in fixed}
    else:
        try:
            if not use_optimiser:
                raise RuntimeError("optimiser off")
            mapping = assign_cpsat(req, stops, min(20.0, req.timeLimitSec / 2), fairness_weight=80 if req.mode == "REBALANCE" else 30)
        except Exception:
            mapping = assign_fallback(req, stops)
            fallback = True
    by_agent: dict[str, list[Stop]] = defaultdict(list)
    for s in stops:
        if s.key in mapping:
            by_agent[mapping[s.key]].append(s)
    agents = {a.id: a for a in req.agents}
    # The routing budget is shared by every run (a bike may make two trips), re-split after each agent so the whole plan
    # stays inside timeLimitSec.
    deadline = t0 + req.timeLimitSec
    runs_left = sum(len(split_runs(v, agents[aid].capacityUnits, 2 if agents[aid].vehicle == "BIKE" else None)) for aid, v in by_agent.items())
    routes: list[dict[str, Any]] = []
    dropped: set[str] = set()
    summaries = []
    for aid, ss in by_agent.items():
        a = agents[aid]
        per_run = max(0.3, (deadline - time.perf_counter()) * 0.9) / max(1, runs_left)
        rs = route_agent(a, ss, depot, req.date, use_optimiser and not fallback, min(per_run, 5.0), req.costs)
        runs_left -= len(rs)
        # Guardrail 2: never beyond shift end + the buffer. Stops that would finish later go back to the board.
        # When re-ordering parcels already given to the agent nothing is dropped; the end of shift job reschedules
        # whatever is left when the shift ends.
        limit = ist_dt(req.date, hm_to_min(a.shift[1]) + SHIFT_BUFFER_MIN)
        for r in rs:
            keep = []
            for st in r["stops"]:
                if req.mode != "RECOMPUTE" and datetime.fromisoformat(st["etaEnd"].replace("Z", "+00:00")) > limit:
                    for pid in st["parcelIds"]:
                        dropped.add(pid)
                else:
                    keep.append(st)
            for n, st in enumerate(keep, start=1):
                st["seq"] = n
            r["stops"] = keep
            if keep:
                r["finish"] = min_to_hm(min(hm_to_min(r["finish"]), hm_to_min(a.shift[1]) + SHIFT_BUFFER_MIN))
        rs = [r for r in rs if r["stops"]]
        ss = [s for s in ss if not any(pid in dropped for pid in s.parcel_ids)]
        routes.extend(rs)
        units = sum(s.units for s in ss)
        pins = sorted({s.parcels[0].pin for s in ss})
        finish = rs[-1]["finish"] if rs else a.shift[0]
        summaries.append({"agentId": aid, "stops": len(ss), "units": units, "finish": finish,
                          "text": f"{a.name or aid}: {len(ss)} stops, {units} units across {len(pins)} PIN codes, finish {finish}"})
    assignments = [{"parcelId": pid, "agentId": mapping[s.key], "window": s.window} for s in stops if s.key in mapping for pid in s.parcel_ids if pid not in dropped]
    unassigned = [{"parcelId": pid, "reason": "No agent with capacity or shift for this window"} for s in stops if s.key not in mapping for pid in s.parcel_ids]
    unassigned += [{"parcelId": pid, "reason": "Would finish after shift end + 30 min"} for pid in sorted(dropped)]
    for r in routes:
        r.pop("finish", None)
    return {"assignments": assignments, "routes": routes, "unassigned": unassigned, "agentSummaries": summaries}, fallback, svc_version


def total_distance(decision: dict[str, Any]) -> float:
    return float(sum(r["distanceKm"] for r in decision["routes"]))


def late_stops(decision: dict[str, Any]) -> int:
    late = 0
    for r in decision["routes"]:
        for s in r["stops"]:
            if not s.get("window"):
                continue
            end = window_bounds_min(s["window"])[1]
            eta = s["etaStart"]
            hh = int(eta[11:13]) * 60 + int(eta[14:16]) + 330
            if hh % (24 * 60) > end:
                late += 1
    return late

