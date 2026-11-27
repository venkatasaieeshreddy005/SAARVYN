"""Synthetic 90 day history for two cities (11-SEED §4–6). Deterministic for a given seed and anchor date."""
from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from sie.datagen.names import BUILDING_SUFFIXES, BUILDING_WORDS, DENY_LIST, FIRST_NAMES, GATED_SUFFIXES, LAST_NAMES
from sie.features import WEEKDAY_FACTOR, festival_info, is_monsoon
from sie.geo import haversine_km
from sie.timeutil import UNITS, WINDOW_IDS, iso_utc, ist_dt, window_bounds_min

HYD_PINS = [
    ("500084", "Kondapur", 17.4622, 78.3568), ("500032", "Gachibowli", 17.4401, 78.3489),
    ("500081", "Madhapur / Hitech City", 17.4483, 78.3915), ("500072", "Kukatpally", 17.4948, 78.3996),
    ("500016", "Ameerpet / Begumpet", 17.4375, 78.4482), ("500034", "Banjara Hills", 17.4156, 78.4347),
    ("500033", "Jubilee Hills", 17.4319, 78.4073), ("500003", "Secunderabad", 17.4399, 78.4983),
    ("500049", "Miyapur", 17.4968, 78.3614), ("500089", "Manikonda", 17.4050, 78.3866),
    ("500014", "Kompally", 17.5360, 78.4870), ("500039", "Uppal", 17.4058, 78.5591),
    ("500074", "LB Nagar", 17.3457, 78.5522), ("500060", "Dilsukhnagar", 17.3688, 78.5247),
    ("500037", "Balanagar", 17.4710, 78.4440),
]
BLR_PINS = [
    ("560102", "HSR Layout", 12.9116, 77.6474), ("560034", "Koramangala", 12.9352, 77.6245),
    ("560066", "Whitefield", 12.9698, 77.7500), ("560038", "Indiranagar", 12.9784, 77.6408),
    ("560100", "Electronic City", 12.8452, 77.6602), ("560037", "Marathahalli", 12.9569, 77.7011),
    ("560076", "BTM Layout", 12.9166, 77.6101), ("560041", "Jayanagar", 12.9308, 77.5838),
    ("560078", "JP Nagar", 12.9063, 77.5857), ("560103", "Bellandur", 12.9304, 77.6784),
    ("560024", "Hebbal", 13.0358, 77.5970), ("560064", "Yelahanka", 13.1007, 77.5963),
    ("560003", "Malleshwaram", 13.0035, 77.5710), ("560070", "Banashankari", 12.9255, 77.5468),
    ("560099", "Bommasandra", 12.8166, 77.6950),
]
W4_FAVOURED = {"500081", "560066", "560100", "560103"}
# Chance a customer is at home, by window, for each kind of customer.
HOME_PATTERNS = {
    "OFFICE": {"W1": 0.42, "W2": 0.5, "W3": 0.75, "W4": 0.97},
    "HOME": {"W1": 0.96, "W2": 0.94, "W3": 0.9, "W4": 0.8},
    "IRREGULAR": {"W1": 0.75, "W2": 0.72, "W3": 0.8, "W4": 0.85},
}

BRANCHES: dict[str, dict[str, Any]] = {
    "HYD-001": {"city": "Hyderabad", "cityCode": "HYD", "base": 110, "pins": HYD_PINS, "depot": (17.4710, 78.4440), "rain": 1.12, "phone_prefix": "9"},
    "BLR-001": {"city": "Bengaluru", "cityCode": "BLR", "base": 125, "pins": BLR_PINS, "depot": (12.8166, 77.6950), "rain": 1.18, "phone_prefix": "8"},
}

AGENTS = [
    ("SAR-HYD-A001", "Kiran Reddy", "hyd.agent01", "HYD-001", "BIKE", "TS09 EK 4521", 40, 32, "500072"),
    ("SAR-HYD-A002", "Sandeep Kumar", "hyd.agent02", "HYD-001", "BIKE", "TS08 FH 1187", 40, 32, "500081"),
    ("SAR-HYD-A003", "Vivek Naidu", "hyd.agent03", "HYD-001", "BIKE", "TS07 GB 9034", 40, 32, "500016"),
    ("SAR-HYD-A004", "Mohammed Irfan", "hyd.agent04", "HYD-001", "BIKE", "TS10 HC 2276", 40, 32, "500003"),
    ("SAR-HYD-A005", "Srikanth Goud", "hyd.agent05", "HYD-001", "VAN", "TS09 UB 6610", 200, 45, "500037"),
    ("SAR-BLR-A001", "Arjun Nair", "blr.agent01", "BLR-001", "BIKE", "KA01 HM 3345", 40, 32, "560034"),
    ("SAR-BLR-A002", "Manish Gowda", "blr.agent02", "BLR-001", "BIKE", "KA03 JK 7781", 40, 32, "560038"),
    ("SAR-BLR-A003", "Prakash Hegde", "blr.agent03", "BLR-001", "BIKE", "KA05 MN 2209", 40, 32, "560041"),
    ("SAR-BLR-A004", "Naveen Kumar", "blr.agent04", "BLR-001", "BIKE", "KA53 EP 6612", 40, 32, "560066"),
    ("SAR-BLR-A005", "Syed Imran", "blr.agent05", "BLR-001", "VAN", "KA51 AC 4490", 200, 45, "560099"),
]

PARTNERS: list[dict[str, Any]] = [
    {"code": "AMZ", "share": 0.50, "cod": 0.18, "grace": 2, "track": "AMZ-DEMO-1", "ret": 0.07},
    {"code": "FKP", "share": 0.32, "cod": 0.26, "grace": 2, "track": "FKP-DEMO-2", "ret": 0.07},
    {"code": "MYN", "share": 0.18, "cod": 0.12, "grace": 3, "track": "MYN-DEMO-3", "ret": 0.14},
]

DEMO_CUSTOMERS = [
    ("priya.sharma", "Priya Sharma", "HYD-001", "500084", "+919876543210"),
    ("kavya.rao", "Kavya Rao", "HYD-001", "500032", "+919848012345"),
    ("aditya.menon", "Aditya Menon", "BLR-001", "560034", "+918050012345"),
    ("rahul.verma", "Rahul Verma", "BLR-001", "560066", "+918147012345"),
]

FAIL_REASONS = [("CUSTOMER_UNAVAILABLE", 0.55), ("CUSTOMER_RESCHEDULE", 0.15), ("WRONG_ADDRESS", 0.08), ("CANNOT_ACCESS", 0.07),
                ("REFUSED", 0.06), ("OTP_NOT_AVAILABLE", 0.05), ("PARCEL_DAMAGED", 0.02), ("OTHER", 0.02)]
WINDOW_CHOICE = {"W1": 0.18, "W2": 0.16, "W3": 0.24, "W4": 0.30}  # remaining 0.12 auto assigned
SERVICE_BASE = {"S": 5.5, "M": 6.5, "L": 8.5}


def _hour_factor(minute_of_day: float) -> float:
    h = minute_of_day / 60
    if 8 <= h < 11:
        return 1.35
    if 17 <= h < 20:
        return 1.45
    return 1.1


@dataclass
class GenResult:
    anchor: date
    seed: int
    agents: list[dict[str, Any]] = field(default_factory=list)
    customers: list[dict[str, Any]] = field(default_factory=list)
    parcels: list[dict[str, Any]] = field(default_factory=list)
    attendance: list[dict[str, Any]] = field(default_factory=list)
    returns: list[dict[str, Any]] = field(default_factory=list)
    incidents: list[dict[str, Any]] = field(default_factory=list)
    legs: list[dict[str, Any]] = field(default_factory=list)
    agent_days: list[dict[str, Any]] = field(default_factory=list)

    def frames(self) -> dict[str, pd.DataFrame]:
        return training_frames(self)


class Generator:
    def __init__(self, seed: int = 2026, days: int = 90, anchor: date | None = None) -> None:
        self.seed = seed
        self.days = days
        self.anchor = anchor or date.today()
        self.rng = np.random.default_rng(seed)
        self.counters: dict[str, int] = {}
        self.res = GenResult(anchor=self.anchor, seed=seed)

    # ---------- helpers ----------
    def _next(self, key: str) -> int:
        self.counters[key] = self.counters.get(key, 0) + 1
        return self.counters[key]

    def _choice(self, items: list[Any], p: list[float] | None = None) -> Any:
        idx = self.rng.choice(len(items), p=p)
        return items[int(idx)]

    def _phone(self, prefix: str) -> str:
        first = str(self.rng.integers(6, 10)) if prefix == "" else prefix
        return "+91" + first + "".join(str(x) for x in self.rng.integers(0, 10, 9))

    def _jitter(self, lat: float, lng: float) -> tuple[float, float]:
        # Gaussian jitter σ 600 m, clipped to 2.5 km.
        for _ in range(10):
            dy, dx = self.rng.normal(0, 0.6, 2)
            if math.hypot(dx, dy) <= 2.5:
                break
        else:
            dx, dy = 0.0, 0.0
        return lat + dy / 111.0, lng + dx / (111.0 * math.cos(math.radians(lat)))

    def _building(self) -> tuple[str, bool]:
        while True:
            name = f"{self._choice(BUILDING_WORDS)} {self._choice(BUILDING_SUFFIXES)}"
            if not any(d in name.lower() for d in DENY_LIST):
                return name, name.split()[-1] in GATED_SUFFIXES

    # ---------- entities ----------
    def make_agents(self) -> None:
        for code, name, username, branch, vtype, reg, cap, maxstops, home in AGENTS:
            pins = BRANCHES[branch]["pins"]
            hp = next(p for p in pins if p[0] == home)
            self.res.agents.append({
                "code": code, "name": name, "username": username, "branchCode": branch,
                "vehicle": {"type": vtype, "regNo": reg, "capacityUnits": cap, "allowsLarge": True, "maxStops": maxstops},
                "homePin": home, "homeBase": {"lat": hp[2], "lng": hp[3]},
                "joinedOn": (self.anchor - timedelta(days=int(self.rng.integers(120, 900)))).isoformat(),
                "phone": self._phone(BRANCHES[branch]["phone_prefix"]),
                # Hidden traits the models can learn from history: how often the agent is absent and how fast they work.
                "absenceRate": float(self.rng.choice([0.01, 0.02, 0.045, 0.1], p=[0.35, 0.35, 0.2, 0.1])),
                "speed": float(self.rng.uniform(0.82, 1.22)),
            })

    def make_customers(self, per_city: int = 900) -> None:
        for username, name, branch, pin, phone in DEMO_CUSTOMERS:
            self.res.customers.append(self._customer(name, branch, pin, phone, f"{username}@saarvyn.test", demo=True))
        for branch, b in BRANCHES.items():
            for _ in range(per_city):
                first = self._choice(FIRST_NAMES)
                last = self._choice(LAST_NAMES)
                pin = self._choice(b["pins"])[0]
                n = self._next("emailseq")
                email = f"{first.lower()}.{last.lower()}.{n:03d}@saarvyn.test"
                self.res.customers.append(self._customer(f"{first} {last}", branch, pin, self._phone(""), email, demo=False))

    def _customer(self, name: str, branch: str, pin: str, phone: str, email: str, demo: bool) -> dict[str, Any]:
        b = BRANCHES[branch]
        p = next(x for x in b["pins"] if x[0] == pin)
        lat, lng = self._jitter(p[2], p[3])
        building, gated = self._building()
        bengaluru = branch == "BLR-001"
        line2 = (f"{int(self.rng.integers(1, 20))} Cross, {int(self.rng.integers(1, 12))} Main" if bengaluru
                 else f"Road No {int(self.rng.integers(1, 13))}")
        flat = int(self.rng.integers(1, 13)) * 100 + int(self.rng.integers(1, 5))
        # When the customer is usually at home: office workers mostly in the evening, others most of the day.
        office_area = pin in W4_FAVOURED
        pattern = str(self.rng.choice(["OFFICE", "HOME", "IRREGULAR"], p=[0.6, 0.25, 0.15] if office_area else [0.4, 0.42, 0.18]))
        has_pref = demo or self.rng.random() < 0.35
        prefs: list[str] = []
        if has_pref:
            if pattern == "OFFICE":
                prefs = ["W4", "W3"]
            elif pattern == "HOME":
                prefs = list(self.rng.choice(["W1", "W2", "W3"], size=2, replace=False))
            else:
                prefs = list(self.rng.choice(WINDOW_IDS, size=2, replace=False, p=[0.22, 0.2, 0.28, 0.30]))
        seq = self._next("customer")
        return {
            "code": f"CUS-{seq:06d}", "name": name, "email": email, "phone": phone, "branchCode": branch, "isDemoAccount": demo,
            "address": {"id": "a1", "label": "Home", "line1": f"Flat {flat}, {building}", "line2": line2,
                        "locality": p[1], "city": b["city"], "pin": pin, "lat": round(lat, 6), "lng": round(lng, 6), "isDefault": True},
            "gated": gated,
            "homePattern": pattern,
            "preferences": {"windows": prefs, "avoidDays": [], "alternateRecipients": [], "combineDeliveries": bool(demo or self.rng.random() < 0.3)},
            "history": {"deliveries": 0, "failures": 0},
        }

    # ---------- volume ----------
    def daily_volume(self, branch: str, d: date) -> int:
        b = BRANCHES[branch]
        fest, mult, post = festival_info(d)
        day_index = (d - (self.anchor - timedelta(days=self.days))).days
        trend = 1 + 0.0015 * day_index
        noise = float(self.rng.lognormal(0, 0.08))
        return max(5, int(round(b["base"] * WEEKDAY_FACTOR[d.weekday()] * mult * trend * noise)))

    # ---------- main ----------
    def run(self) -> GenResult:
        self.make_agents()
        self.make_customers()
        by_branch: dict[str, list[dict[str, Any]]] = {b: [c for c in self.res.customers if c["branchCode"] == b and not c["isDemoAccount"]] for b in BRANCHES}
        start = self.anchor - timedelta(days=self.days)
        rain_days: set[date] = set()
        for i in range(self.days + 2):
            d = start + timedelta(days=i)
            if is_monsoon(d) and self.rng.random() < 0.45:
                rain_days.add(d)
        for i in range(self.days):
            d = start + timedelta(days=i)
            for branch in BRANCHES:
                self._simulate_day(branch, d, by_branch[branch], d in rain_days)
        for branch in BRANCHES:
            self._future(branch, self.anchor, by_branch[branch], live=True)
            self._future(branch, self.anchor + timedelta(days=1), by_branch[branch], live=False)
        return self.res

    def _new_parcel(self, branch: str, d_received: date, cust: dict[str, Any]) -> dict[str, Any]:
        b = BRANCHES[branch]
        partner = self._choice(PARTNERS, [p["share"] for p in PARTNERS])
        cls = self._choice(["S", "M", "L"], [0.62, 0.30, 0.08])
        weight = {"S": int(self.rng.integers(150, 2000)), "M": int(self.rng.integers(2001, 8000)), "L": int(self.rng.integers(8001, 19000))}[cls]
        dims = {"S": [30, 22, 10], "M": [50, 35, 20], "L": [90, 50, 40]}[cls]
        value = int(self.rng.integers(299, 9999)) * 100
        cod = value if self.rng.random() < partner["cod"] else 0
        seq = self._next(f"parcel:{b['cityCode']}:{d_received.year}")
        tseq = self._next(f"track:{partner['code']}")
        if partner["code"] == "AMZ":
            order = f"404-{self.rng.integers(10**6, 10**7)}-{self.rng.integers(10**6, 10**7)}"
        elif partner["code"] == "FKP":
            order = "OD4" + "".join(str(x) for x in self.rng.integers(0, 10, 15))
        else:
            order = f"MYN-{self.rng.integers(10**7, 10**8)}"
        received_min = float(self.rng.uniform(8 * 60, 21.5 * 60))
        return {
            "code": f"SAR-{b['cityCode']}-{d_received.year}-{seq:06d}",
            "partnerCode": partner["code"], "trackingId": f"{partner['track']}{tseq:04d}" if tseq < 10000 else f"{partner['track']}{tseq}",
            "orderId": order, "branchCode": branch, "customerCode": cust["code"], "pin": cust["address"]["pin"],
            "lat": cust["address"]["lat"], "lng": cust["address"]["lng"], "class": cls, "units": UNITS[cls],
            "weightGrams": weight, "dims": dims, "fragile": bool(self.rng.random() < 0.09), "declaredValuePaise": value,
            "codAmountPaise": cod, "promisedBy": (d_received + timedelta(days=int(self.rng.integers(1, 3)))).isoformat(),
            "graceDays": partner["grace"], "receivedAt": iso_utc(ist_dt(d_received, received_min)), "attempts": [],
            "manifestDate": (d_received if received_min > 9 * 60 else d_received - timedelta(days=1)).isoformat(),
        }

    def _pick_window(self, cust: dict[str, Any]) -> tuple[str, bool]:
        prefs = cust["preferences"]["windows"]
        if self.rng.random() < 0.12:
            return (prefs[0] if prefs else self._choice(["W2", "W3"])), False
        if prefs and self.rng.random() < 0.8:
            return prefs[0], True
        ws = list(WINDOW_CHOICE.keys())
        p = np.array(list(WINDOW_CHOICE.values()))
        return self._choice(ws, list(p / p.sum())), True

    def _fail_prob(self, cust: dict[str, Any], parcel: dict[str, Any], window: str, chosen: bool, d: date | None = None) -> float:
        """Chance nobody can take the parcel: mostly whether the customer is home in that window (their pattern),
        plus building access, cash on delivery, rain and festivals. Customers who chose the window are usually home."""
        at_home = HOME_PATTERNS[cust.get("homePattern", "IRREGULAR")][window]
        if chosen:
            at_home = 1 - (1 - at_home) * 0.3  # they picked a time they expect to be in
        p = (1 - at_home) * 0.66 + 0.006
        if cust["gated"]:
            p += 0.025
        if parcel["codAmountPaise"] > 0:
            p += 0.02
        if cust["history"]["deliveries"] == 0:
            p += 0.015
        if d is not None:
            fest, _, _ = festival_info(d)
            if fest:
                p += 0.03
            if is_monsoon(d):
                p += 0.015
        return min(0.9, max(0.008, p))

    def _attendance(self, branch: str, d: date) -> dict[str, bool]:
        fest, _, post = festival_info(d)
        prev_fest, _, _ = festival_info(d - timedelta(days=1))
        base = 1.0
        if fest:
            base = 2.0
        if d.weekday() == 0 and (post or prev_fest):
            base = 2.8
        present: dict[str, bool] = {}
        for a in self.res.agents:
            if a["branchCode"] != branch:
                continue
            p = a.get("absenceRate", 0.04) * base
            # A sick spell often lasts more than one day.
            if a.get("absentYesterday"):
                p = max(p, 0.35)
            absent = bool(self.rng.random() < p)
            a["absentYesterday"] = absent
            present[a["code"]] = not absent
            check_in = None if absent else iso_utc(ist_dt(d, float(self.rng.uniform(8 * 60, 8 * 60 + 32))))
            self.res.attendance.append({"agentCode": a["code"], "date": d.isoformat(), "status": "ABSENT" if absent else "PRESENT",
                                        "checkInAt": check_in, "festival": int(fest), "postFestival": int(post),
                                        "mondayAfterFestival": int(d.weekday() == 0 and (post or prev_fest))})
        if not any(present.values()):
            first = next(iter(present))
            present[first] = True
        return present

    def _simulate_day(self, branch: str, d: date, customers: list[dict[str, Any]], rain: bool) -> None:
        b = BRANCHES[branch]
        n = self.daily_volume(branch, d)
        present = self._attendance(branch, d)
        agents = [a for a in self.res.agents if a["branchCode"] == branch and present[a["code"]]]
        todays: list[tuple[dict[str, Any], dict[str, Any], str, bool]] = []
        for _ in range(n):
            cust = customers[int(self.rng.integers(0, len(customers)))]
            parcel = self._new_parcel(branch, d - timedelta(days=1), cust)
            window, chosen = self._pick_window(cust)
            parcel.update({"deliveryDate": d.isoformat(), "window": window, "windowSource": "CUSTOMER" if chosen else "AUTO"})
            if self.rng.random() < 0.004:
                parcel["intakeDamaged"] = True
                self.res.incidents.append({"type": "DAMAGED_AT_INTAKE", "branchCode": branch, "parcelCode": parcel["code"],
                                           "date": (d - timedelta(days=1)).isoformat(), "severity": "MEDIUM", "resolution": "REPACKED_AND_RELEASED"})
            if self.rng.random() < 0.005:
                self.res.incidents.append({"type": "WRONG_ADDRESS", "branchCode": branch, "parcelCode": parcel["code"],
                                           "date": d.isoformat(), "severity": "LOW", "resolution": "ADDRESS_CORRECTED"})
            todays.append((parcel, cust, window, chosen))
        self._run_routes(branch, d, todays, agents, rain, b["depot"])
        if self.rng.random() < 0.001 * len(todays):
            p = todays[int(self.rng.integers(0, len(todays)))][0]
            self.res.incidents.append({"type": "MISSING_AT_WAREHOUSE", "branchCode": branch, "parcelCode": p["code"], "date": d.isoformat(),
                                       "severity": "HIGH", "resolution": "FOUND"})

    def _run_routes(self, branch: str, d: date, todays: list[tuple[dict[str, Any], dict[str, Any], str, bool]],
                    agents: list[dict[str, Any]], rain: bool, depot: tuple[float, float]) -> None:
        rain_factor = BRANCHES[branch]["rain"] if rain else 1.0
        fest, _, _ = festival_info(d)
        agent_stats: dict[str, dict[str, Any]] = {a["code"]: {"stops": 0, "success": 0, "gps": [], "manual": 0, "minutes": 0.0, "cod_var": 0.0} for a in agents}
        for w in WINDOW_IDS:
            items = [t for t in todays if t[2] == w]
            if not items:
                continue
            # Sweep clustering around the depot, split across agents in proportion to capacity.
            items.sort(key=lambda t: math.atan2(t[0]["lat"] - depot[0], t[0]["lng"] - depot[1]))
            weights = np.array([2.0 if a["vehicle"]["type"] == "VAN" else 1.0 for a in agents])
            cuts = np.round(np.cumsum(weights / weights.sum()) * len(items)).astype(int)
            prev = 0
            ws, we = window_bounds_min(w)
            for ai, agent in enumerate(agents):
                chunk = items[prev:cuts[ai]]
                prev = cuts[ai]
                if not chunk:
                    continue
                pos = (agent["homeBase"]["lat"], agent["homeBase"]["lng"]) if w != "W1" else depot
                clock = ws + float(self.rng.normal(0, 6))
                first_leg = True
                remaining = list(chunk)
                while remaining:
                    remaining.sort(key=lambda t: haversine_km(pos, (t[0]["lat"], t[0]["lng"])))
                    parcel, cust, window, chosen = remaining.pop(0)
                    if clock > we + 20 or agent_stats[agent["code"]]["stops"] >= agent["vehicle"]["maxStops"]:
                        # Overloaded window: the stop is carried to the next day without an attempt.
                        self._after_failure(parcel, cust, d, "CARRY_OVER")
                        continue
                    dest = (parcel["lat"], parcel["lng"])
                    km = haversine_km(pos, dest) * 1.35
                    free = km / 30.0 * 60.0
                    actual = free * _hour_factor(clock) * rain_factor * float(self.rng.lognormal(0, 0.18))
                    self.res.legs.append({"date": d.isoformat(), "branch": branch, "hour": int(clock // 60), "weekday": d.weekday(),
                                          "monsoon": int(is_monsoon(d)), "rain": int(rain), "festival": int(fest),
                                          "zone_pair": int(parcel["pin"]) % 97, "osrm_min": round(free, 3), "km": round(km, 3),
                                          "actual_min": round(actual, 3)})
                    if first_leg:
                        # The agent travels to the first stop before the window opens.
                        first_leg = False
                    else:
                        clock += actual
                    # Occasional disruption (traffic jam, long queue at a gate) explains late stops.
                    if self.rng.random() < 0.02:
                        clock += float(self.rng.uniform(20, 90))
                    arrive = max(clock, ws - 10)
                    service = float(SERVICE_BASE[parcel["class"]] * agent.get("speed", 1.0) * self.rng.lognormal(0, 0.18) * (1 + 0.15 * (parcel["units"] - 1)))
                    if parcel["codAmountPaise"] > 0:
                        service += 2.5
                    if cust["gated"]:
                        service += 1.0
                    finish = arrive + service
                    clock = finish
                    pos = dest
                    failed = self.rng.random() < self._fail_prob(cust, parcel, window, chosen, d)
                    attempt_no = len(parcel["attempts"]) + 1
                    gps_m = float(abs(self.rng.normal(40, 35)))
                    manual = bool(self.rng.random() < 0.02)
                    st = agent_stats[agent["code"]]
                    st["stops"] += 1
                    st["gps"].append(gps_m)
                    st["manual"] += int(manual)
                    st["minutes"] += actual + service
                    attempt = {"n": attempt_no, "date": d.isoformat(), "agentCode": agent["code"], "window": window,
                               "arrivedAt": iso_utc(ist_dt(d, arrive)), "finishedAt": iso_utc(ist_dt(d, finish)),
                               "serviceMinutes": round(service, 2), "distanceMeters": int(gps_m), "manual": manual,
                               "chosen": chosen, "firstTime": cust["history"]["deliveries"] == 0,
                               "custDeliveries": cust["history"]["deliveries"], "custFailures": cust["history"]["failures"],
                               "prefMatch": bool(cust["preferences"]["windows"] and window == cust["preferences"]["windows"][0]),
                               "gated": cust["gated"], "outcome": "FAILED" if failed else "DELIVERED"}
                    if failed:
                        reason = self._choice([r for r, _ in FAIL_REASONS], [p for _, p in FAIL_REASONS])
                        attempt["failureReason"] = reason
                        cust["history"]["failures"] += 1
                        parcel["attempts"].append(attempt)
                        self._after_failure(parcel, cust, d, reason)
                    else:
                        st["success"] += 1
                        cust["history"]["deliveries"] += 1
                        attempt["onTime"] = bool(finish <= we)
                        parcel["attempts"].append(attempt)
                        self._close_delivered(parcel, d, finish, we)
            # end agents
        for a in agents:
            st = agent_stats[a["code"]]
            if st["stops"] == 0:
                continue
            cod_var = 0.0
            if self.rng.random() < 0.002 * 10:
                cod_var = float(self.rng.uniform(50, 500))
                self.res.incidents.append({"type": "COD_MISMATCH", "branchCode": branch, "agentCode": a["code"], "date": d.isoformat(),
                                           "severity": "MEDIUM", "resolution": "COUNT_ERROR", "shortPaise": int(cod_var * 100)})
            self.res.agent_days.append({"date": d.isoformat(), "agentCode": a["code"], "branch": branch,
                                        "success_rate": st["success"] / st["stops"], "gps_far_m": float(np.mean(st["gps"])),
                                        "manual_entries": st["manual"], "min_per_stop": st["minutes"] / st["stops"],
                                        "cod_variance": cod_var, "stops": st["stops"], "injected": 0})

    def _after_failure(self, parcel: dict[str, Any], cust: dict[str, Any], d: date, reason: str) -> None:
        attempts = len(parcel["attempts"])
        if reason == "CARRY_OVER" and attempts >= 3:
            reason = "OTHER"
        deadline = date.fromisoformat(parcel["promisedBy"]) + timedelta(days=parcel["graceDays"])
        next_day = d + timedelta(days=1)
        if reason == "REFUSED" or attempts >= 3 or next_day > deadline or next_day >= self.anchor:
            # History is closed before the anchor day, so any unresolved failure is returned to the partner.
            parcel["status"] = "RTO_HANDED_OVER"
            parcel["closedAt"] = iso_utc(ist_dt(d + timedelta(days=1), 15 * 60))
            parcel["rescheduleCount"] = parcel.get("rescheduleCount", 0)
            self.res.parcels.append(parcel)
            return
        # Re-attempt on the next day in a (possibly) new window chosen by the customer.
        window, chosen = self._pick_window(cust)
        parcel["deliveryDate"] = next_day.isoformat()
        parcel["window"] = window
        parcel["windowSource"] = "CUSTOMER" if chosen else "AUTO"
        parcel["rescheduleCount"] = parcel.get("rescheduleCount", 0)
        fail = self.rng.random() < self._fail_prob(cust, parcel, window, chosen, next_day)
        agents = [a for a in self.res.agents if a["branchCode"] == parcel["branchCode"]]
        agent = agents[int(self.rng.integers(0, len(agents)))]
        ws, we = window_bounds_min(window)
        arrive = float(self.rng.uniform(ws, we - 20))
        service = float(SERVICE_BASE[parcel["class"]] * agent.get("speed", 1.0) * self.rng.lognormal(0, 0.18) * (1 + 0.15 * (parcel["units"] - 1)))
        attempt = {"n": len(parcel["attempts"]) + 1, "date": next_day.isoformat(), "agentCode": agent["code"], "window": window,
                   "arrivedAt": iso_utc(ist_dt(next_day, arrive)), "finishedAt": iso_utc(ist_dt(next_day, arrive + service)),
                   "serviceMinutes": round(service, 2), "distanceMeters": int(abs(self.rng.normal(40, 35))), "manual": False,
                   "chosen": chosen, "firstTime": False, "custDeliveries": cust["history"]["deliveries"],
                   "custFailures": cust["history"]["failures"], "prefMatch": bool(cust["preferences"]["windows"] and window == cust["preferences"]["windows"][0]),
                   "gated": cust["gated"], "outcome": "FAILED" if fail else "DELIVERED"}
        if fail:
            r = self._choice([x for x, _ in FAIL_REASONS], [p for _, p in FAIL_REASONS])
            attempt["failureReason"] = r
            parcel["attempts"].append(attempt)
            cust["history"]["failures"] += 1
            self._after_failure(parcel, cust, next_day, r)
        else:
            attempt["onTime"] = True
            parcel["attempts"].append(attempt)
            cust["history"]["deliveries"] += 1
            self._close_delivered(parcel, next_day, arrive + service, we)

    def _close_delivered(self, parcel: dict[str, Any], d: date, finish_min: float, window_end: int) -> None:
        parcel["status"] = "DELIVERED"
        parcel["deliveredAt"] = iso_utc(ist_dt(d, finish_min))
        parcel["onTime"] = bool(finish_min <= window_end)
        parcel["closedAt"] = parcel["deliveredAt"]
        self.res.parcels.append(parcel)
        partner = next(p for p in PARTNERS if p["code"] == parcel["partnerCode"])
        if d + timedelta(days=1) < self.anchor and self.rng.random() < partner["ret"]:
            offset = int(self.rng.integers(1, 10))
            pdate = d + timedelta(days=offset)
            seq = self._next(f"return:{parcel['code'][4:7]}:{pdate.year}")
            done = pdate < self.anchor - timedelta(days=1)
            exchange = bool(self.rng.random() < 0.03 / 0.07)
            self.res.returns.append({
                "code": f"RET-{parcel['code'][4:7]}-{pdate.year}-{seq:06d}", "partnerCode": parcel["partnerCode"],
                "partnerReturnId": f"{parcel['partnerCode']}-RET-{seq:05d}", "originalParcelCode": parcel["code"],
                "customerCode": parcel["customerCode"], "branchCode": parcel["branchCode"], "pin": parcel["pin"],
                "lat": parcel["lat"], "lng": parcel["lng"], "reason": self._choice(["Size does not fit", "Changed my mind", "Item not as described", "Damaged item"]),
                "pickupDate": pdate.isoformat(), "window": self._choice(WINDOW_IDS), "status": "HANDED_TO_PARTNER" if done else "SCHEDULED",
                "condition": "GOOD" if self.rng.random() < 0.9 else "DAMAGED", "exchange": exchange and done,
                "requestedAt": iso_utc(ist_dt(pdate - timedelta(days=1), 11 * 60)),
            })

    def _future(self, branch: str, d: date, customers: list[dict[str, Any]], live: bool) -> None:
        """Today's parcels (scheduled, to be placed in state by the Node seed) and tomorrow's (received or manifested)."""
        n = self.daily_volume(branch, d)
        for _ in range(n):
            cust = customers[int(self.rng.integers(0, len(customers)))]
            if live:
                parcel = self._new_parcel(branch, d - timedelta(days=1), cust)
                window, chosen = self._pick_window(cust)
                parcel.update({"deliveryDate": d.isoformat(), "window": window, "windowSource": "CUSTOMER" if chosen else "AUTO",
                               "status": "SCHEDULED", "failProb": self._fail_prob(cust, parcel, window, chosen)})
            else:
                parcel = self._new_parcel(branch, d - timedelta(days=1), cust)
                arrived = self.rng.random() < 0.7
                parcel["status"] = "RECEIVED" if arrived else "MANIFESTED"
                if not arrived:
                    parcel.pop("receivedAt", None)
                    parcel["expectedArrival"] = iso_utc(ist_dt(d - timedelta(days=1), float(self.rng.uniform(15 * 60, 21 * 60))))
                    parcel["arrivalProb"] = round(float(self.rng.uniform(0.7, 0.98)), 2)
                parcel["earliestDate"] = d.isoformat()
                parcel["prefWindows"] = cust["preferences"]["windows"]
            self.res.parcels.append(parcel)


def training_frames(res: GenResult) -> dict[str, pd.DataFrame]:
    """Parquet friendly training tables for every ML capability."""
    hist = [p for p in res.parcels if p.get("status") in ("DELIVERED", "RTO_HANDED_OVER")]
    first_day: dict[str, str] = {}
    rows = []
    for p in hist:
        # Demand is counted on the planned delivery day (received date + 1), not on carried over attempt days.
        d0 = (pd.Timestamp(p["receivedAt"]).tz_convert("Asia/Kolkata").date() + timedelta(days=1)).isoformat()
        first_day[p["code"]] = d0
        rows.append({"date": d0, "branch": p["branchCode"], "pin": p["pin"], "partner": p["partnerCode"]})
    demand = pd.DataFrame(rows).groupby(["date", "branch", "pin"]).size().reset_index(name="parcels")
    # Fill missing PIN days with 0 so lags line up.
    all_dates = pd.date_range(pd.to_datetime(demand["date"]).min(), pd.to_datetime(demand["date"]).max()).date
    pins = demand[["branch", "pin"]].drop_duplicates()
    grid = pins.merge(pd.DataFrame({"date": [d.isoformat() for d in all_dates]}), how="cross")
    demand = grid.merge(demand, on=["date", "branch", "pin"], how="left").fillna({"parcels": 0})

    attempts = []
    for p in hist:
        for a in p["attempts"]:
            attempts.append({
                "date": a["date"], "branch": p["branchCode"], "pin": p["pin"], "agent": a["agentCode"], "cls": p["class"],
                "units": p["units"], "cod": int(p["codAmountPaise"] > 0), "fragile": int(p["fragile"]), "gated": int(a["gated"]),
                "window": a["window"], "attempt_no": a["n"], "first_time": int(a["firstTime"]), "chosen": int(a["chosen"]),
                "pref_match": int(a["prefMatch"]), "cust_failures": a["custFailures"], "cust_deliveries": a["custDeliveries"],
                "service_min": a["serviceMinutes"], "failed": int(a["outcome"] == "FAILED"), "reason": a.get("failureReason", ""),
            })
    att = pd.DataFrame(attempts)
    attendance = pd.DataFrame(res.attendance)
    ret_rows = [{"date": r["pickupDate"], "branch": r["branchCode"], "pin": r["pin"]} for r in res.returns]
    returns_daily = (pd.DataFrame(ret_rows).groupby(["date", "branch", "pin"]).size().reset_index(name="returns")
                     if ret_rows else pd.DataFrame(columns=["date", "branch", "pin", "returns"]))
    return {"demand": demand, "attempts": att, "travel": pd.DataFrame(res.legs), "attendance": attendance,
            "returns_daily": returns_daily, "agent_days": pd.DataFrame(res.agent_days)}


def generate(seed: int = 2026, days: int = 90, anchor: date | None = None) -> GenResult:
    return Generator(seed=seed, days=days, anchor=anchor).run()


def sanity_checks(res: GenResult) -> list[str]:
    """11-SEED §5 sanity checks. Returns a list of failures (empty when all pass)."""
    errors: list[str] = []
    df = training_frames(res)["demand"].groupby(["date", "branch"])["parcels"].sum().reset_index()
    for _, row in df.iterrows():
        d = date.fromisoformat(row["date"])
        fest, mult, post = festival_info(d)
        base = BRANCHES[row["branch"]]["base"] * WEEKDAY_FACTOR[d.weekday()]
        if not fest and not post and not (0.5 * base <= row["parcels"] <= 1.6 * base):
            errors.append(f"volume out of range {row['branch']} {row['date']}: {row['parcels']}")
    for p in res.parcels:
        if p.get("status") == "DELIVERED":
            last = p["attempts"][-1]
            if last["outcome"] != "DELIVERED":
                errors.append(f"{p['code']} delivered without a successful attempt")
            t = pd.Timestamp(p["deliveredAt"]).tz_convert("Asia/Kolkata")
            if not (8 * 60 + 30 <= t.hour * 60 + t.minute <= 23 * 60 + 59):
                errors.append(f"{p['code']} delivered outside working hours {t}")
    for a in res.agent_days:
        cap = next(x for x in res.agents if x["code"] == a["agentCode"])["vehicle"]["maxStops"]
        if a["stops"] > cap:
            errors.append(f"{a['agentCode']} exceeded stops on {a['date']}")
    return errors


def write(res: GenResult, out: Path) -> dict[str, int]:
    out.mkdir(parents=True, exist_ok=True)
    counts: dict[str, int] = {}
    for name in ("agents", "customers", "parcels", "attendance", "returns", "incidents"):
        rows = getattr(res, name)
        with open(out / f"{name}.jsonl", "w", encoding="utf-8") as f:
            for r in rows:
                f.write(json.dumps(r, separators=(",", ":"), default=str) + "\n")
        counts[name] = len(rows)
    train = out / "training"
    train.mkdir(exist_ok=True)
    for name, frame in training_frames(res).items():
        frame.to_parquet(train / f"{name}.parquet", index=False)
    meta = {"seed": res.seed, "anchor": res.anchor.isoformat(), "counts": counts}
    (out / "meta.json").write_text(json.dumps(meta, indent=2))
    return counts


def load_or_generate(data_dir: str | Path, seed: int = 2026, days: int = 90, anchor: date | None = None) -> dict[str, pd.DataFrame]:
    """Used by notebooks: loads training parquet from data_dir if present, else generates it."""
    d = Path(data_dir)
    train = d / "training"
    if not (train / "demand.parquet").exists():
        write(generate(seed=seed, days=days, anchor=anchor), d)
    return {p.stem: pd.read_parquet(p) for p in train.glob("*.parquet")}
