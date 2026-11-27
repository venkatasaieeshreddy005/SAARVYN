"""Sample payloads shared by API, contract and capability tests."""
from __future__ import annotations

from typing import Any

from sie.datagen.generator import HYD_PINS


def parcels(n: int = 40, date: str = "2026-11-14", windows: bool = True) -> list[dict[str, Any]]:
    out = []
    for i in range(n):
        pin = HYD_PINS[i % len(HYD_PINS)]
        cls = "SML"[i % 7 // 3] if i % 11 else "L"
        out.append({"id": f"SAR-HYD-2026-{i + 1:06d}", "pin": pin[0], "lat": pin[2] + (i % 5) * 0.002, "lng": pin[3] - (i % 3) * 0.002,
                    "class": cls, "units": {"S": 1, "M": 2, "L": 4}[cls], "promisedBy": date, "status": "SCHEDULED" if windows else "RECEIVED",
                    "window": ["W1", "W2", "W3", "W4"][i % 4] if windows else None, "prefWindows": ["W4", "W3"] if i % 3 == 0 else [],
                    "codAmount": 49900 if i % 5 == 0 else 0, "customerId": f"C{i % 30}"})
    # Optional fields are omitted, never null (matches the Zod contract).
    return [{k: v for k, v in p.items() if v is not None} for p in out]


def agents(n: int = 4) -> list[dict[str, Any]]:
    base = [("SAR-HYD-A001", "BIKE", 40, 32, ("08:30", "18:00")), ("SAR-HYD-A002", "BIKE", 40, 32, ("11:30", "21:00")),
            ("SAR-HYD-A003", "BIKE", 40, 32, ("08:30", "18:00")), ("SAR-HYD-A004", "BIKE", 40, 32, ("11:30", "21:00")),
            ("SAR-HYD-A005", "VAN", 200, 45, ("08:30", "18:00")), ("SAR-HYD-A006", "BIKE", 40, 32, ("11:30", "21:00"))]
    return [{"id": a, "name": a, "shift": list(sh), "vehicle": v, "capacityUnits": c, "maxStops": m, "allowsLarge": True,
             "homeBase": {"lat": 17.45, "lng": 78.40}} for a, v, c, m, sh in base[:n]]


def slot_plan(n_parcels: int = 40, n_agents: int = 4, reservations: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    return {"branchCode": "HYD-001", "planDate": "2026-11-14",
            "settings": {"windows": ["W1", "W2", "W3", "W4"], "bufferPct": 10, "capacityMultiplierMax": 1.5},
            "parcels": parcels(n_parcels, windows=False), "agents": agents(n_agents),
            "reservations": reservations or [{"window": "W3", "pin": "500084", "units": 6}], "depot": {"lat": 17.471, "lng": 78.444},
            "history": [], "pins": [{"pin": p[0], "lat": p[2], "lng": p[3]} for p in HYD_PINS]}


def dispatch(n_parcels: int = 40, n_agents: int = 4, mode: str = "FINAL") -> dict[str, Any]:
    return {"branchCode": "HYD-001", "date": "2026-11-14", "mode": mode, "parcels": parcels(n_parcels), "agents": agents(n_agents),
            "depot": {"lat": 17.471, "lng": 78.444}, "fixed": [], "timeLimitSec": 10}
