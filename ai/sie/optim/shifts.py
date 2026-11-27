"""AI-13 weekly shift roster (CP-SAT) with the fallback: copy last week's roster."""
from __future__ import annotations

import math
from datetime import date, timedelta
from typing import Any

MORNING = ("08:30", "18:00")
EVENING = ("11:30", "21:00")


def suggest(agents: list[dict[str, Any]], week_start: str, demand: dict[str, dict[str, float]], leave: dict[str, list[str]],
            time_limit: float = 10.0) -> list[dict[str, Any]]:
    """agents: {id}; demand: date → {W1..W4: stops}; leave: agentId → dates. Returns [{agentId, date, template}]."""
    from ortools.sat.python import cp_model

    days = [(date.fromisoformat(week_start) + timedelta(days=i)).isoformat() for i in range(7)]
    m = cp_model.CpModel()
    mor: dict[tuple[str, str], Any] = {}
    eve: dict[tuple[str, str], Any] = {}
    for a in agents:
        for d in days:
            mor[(a["id"], d)] = m.new_bool_var(f"m_{a['id']}_{d}")
            eve[(a["id"], d)] = m.new_bool_var(f"e_{a['id']}_{d}")
            m.add(mor[(a["id"], d)] + eve[(a["id"], d)] <= 1)
            if d in leave.get(a["id"], []):
                m.add(mor[(a["id"], d)] + eve[(a["id"], d)] == 0)
        m.add(sum(mor[(a["id"], d)] + eve[(a["id"], d)] for d in days) <= 6)
    shortfall = []
    stops_per_agent_window = 7
    for d in days:
        dem = demand.get(d, {})
        # Coverage: morning shift covers W1, W2, W3; evening covers W2, W3, W4.
        need = {w: math.ceil(dem.get(w, 0) / stops_per_agent_window) for w in ("W1", "W2", "W3", "W4")}
        for w, cover in (("W1", "m"), ("W2", "b"), ("W3", "b"), ("W4", "e")):
            expr = []
            for a in agents:
                if cover in ("m", "b"):
                    expr.append(mor[(a["id"], d)])
                if cover in ("e", "b"):
                    expr.append(eve[(a["id"], d)])
            s = m.new_int_var(0, 100, f"s_{d}_{w}")
            m.add(sum(expr) + s >= need[w])
            shortfall.append(s)
    evenings = []
    for a in agents:
        ev = m.new_int_var(0, 7, f"ev_{a['id']}")
        m.add(ev == sum(eve[(a["id"], d)] for d in days))
        evenings.append(ev)
    max_ev = m.new_int_var(0, 7, "maxev")
    for ev in evenings:
        m.add(max_ev >= ev)
    total_shifts = sum(mor.values()) + sum(eve.values())
    m.minimize(1000 * sum(shortfall) + 20 * max_ev + total_shifts)
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = time_limit
    solver.parameters.random_seed = 2026
    status = solver.solve(m)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        raise RuntimeError("no roster found")
    out = []
    for a in agents:
        for d in days:
            if solver.value(mor[(a["id"], d)]):
                out.append({"agentId": a["id"], "date": d, "template": "MORNING", "start": MORNING[0], "end": MORNING[1]})
            elif solver.value(eve[(a["id"], d)]):
                out.append({"agentId": a["id"], "date": d, "template": "EVENING", "start": EVENING[0], "end": EVENING[1]})
    return out


def copy_last_week(last_week: list[dict[str, Any]], week_start: str, leave: dict[str, list[str]]) -> list[dict[str, Any]]:
    out = []
    for s in last_week:
        d = (date.fromisoformat(s["date"]) + timedelta(days=7)).isoformat()
        if d < week_start or d in leave.get(s["agentId"], []):
            continue
        out.append({**s, "date": d})
    return out
