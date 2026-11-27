"""OSRM client with a haversine fallback (D-48) and an in memory / Redis matrix cache."""
from __future__ import annotations

import hashlib
import json
import math
from collections import OrderedDict
from collections.abc import Sequence

import httpx

from sie.config import get_settings

Point = tuple[float, float]  # (lat, lng)


def haversine_km(a: Point, b: Point) -> float:
    r = 6371.0
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def fallback_minutes(a: Point, b: Point, vehicle: str = "BIKE") -> float:
    km = haversine_km(a, b) * 1.35
    return km / (18.0 if vehicle == "VAN" else 22.0) * 60.0


class _LRU:
    def __init__(self, size: int = 256) -> None:
        self.size = size
        self.data: OrderedDict[str, object] = OrderedDict()

    def get(self, k: str) -> object | None:
        if k in self.data:
            self.data.move_to_end(k)
            return self.data[k]
        return None

    def put(self, k: str, v: object) -> None:
        self.data[k] = v
        self.data.move_to_end(k)
        while len(self.data) > self.size:
            self.data.popitem(last=False)


_cache = _LRU()
_status: dict[str, str] = {"mode": "unknown"}


def routing_mode() -> str:
    """'osrm' when the last OSRM call worked, 'fallback' otherwise."""
    return _status["mode"]


def _redis():  # type: ignore[no-untyped-def]
    url = get_settings().redis_url
    if not url:
        return None
    try:
        import redis

        r = redis.Redis.from_url(url, socket_timeout=0.5)
        r.ping()
        return r
    except Exception:
        return None


def matrix(points: Sequence[Point], vehicle: str = "BIKE") -> tuple[list[list[float]], list[list[float]], bool]:
    """Returns (minutes, km, used_fallback) for all pairs. OSRM table when available, else haversine × 1.35."""
    key = "sar:mx:" + hashlib.sha1(json.dumps([vehicle, [(round(p[0], 5), round(p[1], 5)) for p in points]]).encode()).hexdigest()
    cached = _cache.get(key)
    if cached is not None:
        return cached  # type: ignore[return-value]
    r = _redis()
    if r is not None:
        try:
            raw = r.get(key)
            if raw:
                val = json.loads(raw)
                out = (val[0], val[1], bool(val[2]))
                _cache.put(key, out)
                return out
        except Exception:
            pass
    result = _osrm_table(points, vehicle)
    if result is None:
        mins = [[fallback_minutes(a, b, vehicle) for b in points] for a in points]
        kms = [[haversine_km(a, b) * 1.35 for b in points] for a in points]
        result = (mins, kms, True)
        _status["mode"] = "fallback"
    else:
        _status["mode"] = "osrm"
    _cache.put(key, result)
    if r is not None:
        try:
            r.setex(key, 6 * 3600, json.dumps([result[0], result[1], result[2]]))
        except Exception:
            pass
    return result


def _osrm_table(points: Sequence[Point], vehicle: str) -> tuple[list[list[float]], list[list[float]], bool] | None:
    if len(points) < 2 or len(points) > 400:
        return None
    s = get_settings()
    coords = ";".join(f"{p[1]:.6f},{p[0]:.6f}" for p in points)
    try:
        resp = httpx.get(f"{s.osrm_url}/table/v1/driving/{coords}", params={"annotations": "duration,distance"}, timeout=s.osrm_timeout)
        if resp.status_code != 200:
            return None
        data = resp.json()
        factor = 1.15 if vehicle == "VAN" else 1.0
        mins = [[(d or 0) / 60.0 * factor for d in row] for row in data["durations"]]
        kms = [[(d or 0) / 1000.0 for d in row] for row in data["distances"]]
        return mins, kms, False
    except Exception:
        return None


def route_geometry(points: Sequence[Point]) -> list[tuple[float, float]]:
    """[lng, lat] line through the points; OSRM route geometry when available, else the straight polyline."""
    if len(points) < 2:
        return [(p[1], p[0]) for p in points]
    s = get_settings()
    coords = ";".join(f"{p[1]:.6f},{p[0]:.6f}" for p in points[:100])
    try:
        resp = httpx.get(f"{s.osrm_url}/route/v1/driving/{coords}", params={"overview": "simplified", "geometries": "geojson"}, timeout=s.osrm_timeout)
        if resp.status_code == 200:
            return [tuple(c) for c in resp.json()["routes"][0]["geometry"]["coordinates"]]  # type: ignore[misc]
    except Exception:
        pass
    return [(p[1], p[0]) for p in points]
