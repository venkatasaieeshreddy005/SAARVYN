"""IST helpers mirroring packages/shared/src/time.ts."""
from __future__ import annotations

from datetime import UTC, date, datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))
WINDOWS: dict[str, tuple[str, str]] = {"W1": ("09:00", "12:00"), "W2": ("12:00", "15:00"), "W3": ("15:00", "18:00"), "W4": ("18:00", "21:00")}
WINDOW_IDS = ["W1", "W2", "W3", "W4"]
UNITS = {"S": 1, "M": 2, "L": 4}


def hm_to_min(hm: str) -> int:
    h, m = hm.split(":")
    return int(h) * 60 + int(m)


def min_to_hm(m: float) -> str:
    m = int(round(m))
    return f"{m // 60:02d}:{m % 60:02d}"


def ist_dt(day: str | date, hm: str | float) -> datetime:
    d = date.fromisoformat(day) if isinstance(day, str) else day
    mins = hm_to_min(hm) if isinstance(hm, str) else int(round(hm))
    return datetime(d.year, d.month, d.day, tzinfo=IST) + timedelta(minutes=mins)


def iso_utc(dt: datetime) -> str:
    return dt.astimezone(UTC).isoformat().replace("+00:00", "Z")


def window_bounds_min(w: str) -> tuple[int, int]:
    s, e = WINDOWS[w]
    return hm_to_min(s), hm_to_min(e)


def today_ist() -> date:
    return datetime.now(IST).date()
