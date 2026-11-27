"""Hard guardrails (08 §3). The Node API enforces the same rules before applying any SIE output; this mirror is used by
notebook 13 and the property tests."""
from __future__ import annotations

from collections import defaultdict
from typing import Any

from sie.timeutil import hm_to_min


def validate_slot_plan(capacity: list[dict[str, Any]], reserved: dict[tuple[str, str], int], fallback: dict[tuple[str, str], int],
                       multiplier: float) -> list[str]:
    errors = []
    for c in capacity:
        key = (c["window"], c["pin"])
        if c["units"] < reserved.get(key, 0):
            errors.append(f"capacity below reserved units for {key}")
        if fallback.get(key) is not None and c["units"] > max(fallback[key], 1) * multiplier + 1e-9:
            errors.append(f"capacity above {multiplier}x fallback for {key}")
    return errors


def validate_dispatch(decision: dict[str, Any], agents: dict[str, dict[str, Any]], parcels: dict[str, dict[str, Any]],
                      active_reservations: dict[str, str], branch: str) -> list[str]:
    """agents: id → {branch, capacityUnits, maxStops, shiftEnd}; parcels: id → {branch, units, status, window, agentId?}."""
    errors = []
    stops: dict[str, int] = defaultdict(int)
    units_run: dict[tuple[str, int], int] = defaultdict(int)
    for a in decision.get("assignments", []):
        p = parcels.get(a["parcelId"])
        ag = agents.get(a["agentId"])
        if p is None or ag is None:
            errors.append(f"unknown parcel or agent in {a}")
            continue
        if ag["branch"] != branch or p["branch"] != branch:
            errors.append(f"cross branch assignment {a['parcelId']}")
        if p["status"] == "OUT_FOR_DELIVERY" and p.get("agentId") and p["agentId"] != a["agentId"]:
            errors.append(f"moved out for delivery parcel {a['parcelId']}")
        if a.get("window") and active_reservations.get(a["parcelId"]) and a["window"] != active_reservations[a["parcelId"]]:
            errors.append(f"changed active reservation window for {a['parcelId']}")
    for r in decision.get("routes", []):
        ag = agents.get(r["agentId"])
        if not ag:
            continue
        stops[r["agentId"]] += len(r["stops"])
        for s in r["stops"]:
            units_run[(r["agentId"], r["run"])] += sum(parcels[p]["units"] for p in s["parcelIds"] if p in parcels)
            eta = s["etaEnd"]
            hh = (int(eta[11:13]) * 60 + int(eta[14:16]) + 330) % (24 * 60)
            if hh > hm_to_min(ag["shiftEnd"]) + 30:
                errors.append(f"{r['agentId']} works past shift end + 30 min")
                break
    for aid, n in stops.items():
        if n > agents[aid]["maxStops"]:
            errors.append(f"{aid} exceeds max stops")
    for (aid, run), u in units_run.items():
        if u > agents[aid]["capacityUnits"]:
            errors.append(f"{aid} run {run} exceeds vehicle capacity")
    return errors
