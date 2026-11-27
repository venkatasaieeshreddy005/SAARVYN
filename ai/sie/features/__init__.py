"""Shared feature pipeline (08 §6). The same functions feed training, serving and the notebooks."""
from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import pandas as pd

# Configurable festival calendar: (name, start month-day, length days, multiplier).
FESTIVALS: list[tuple[str, str, int, float]] = [
    ("Republic Day sale", "01-17", 6, 1.5),
    ("Independence Day sale", "08-06", 6, 1.5),
    ("Great Indian Festival", "09-26", 7, 1.65),
    ("Big Billion Days", "10-04", 7, 1.7),
    ("Dussehra", "10-18", 4, 1.5),
    ("Diwali", "11-05", 7, 1.6),
    ("Christmas", "12-20", 6, 1.5),
]
HOLIDAYS = {"01-26", "08-15", "10-02", "11-08", "12-25"}
FESTIVAL_NAMES = [f[0] for f in FESTIVALS]
WEEKDAY_FACTOR = {0: 1.15, 1: 1.05, 2: 1.0, 3: 1.0, 4: 0.95, 5: 0.9, 6: 0.6}  # Monday=0


def festival_info(d: date) -> tuple[bool, float, bool]:
    """(in festival window, multiplier, in post festival week)."""
    for _, md, length, mult in FESTIVALS:
        start = date(d.year, int(md[:2]), int(md[3:]))
        if start <= d < start + timedelta(days=length):
            return True, mult, False
        if start + timedelta(days=length) <= d < start + timedelta(days=length + 7):
            return False, 0.85, True
    return False, 1.0, False


def is_monsoon(d: date) -> bool:
    return 6 <= d.month <= 9


def calendar_features(d: date) -> dict[str, float]:
    fest, mult, post = festival_info(d)
    return {
        "weekday": d.weekday(),
        "dom": d.day,
        "woy": int(d.isocalendar().week),
        "month": d.month,
        "holiday": float(d.strftime("%m-%d") in HOLIDAYS),
        "festival": float(fest),
        "festival_mult": mult,
        "post_festival": float(post),
        "monsoon": float(is_monsoon(d)),
    }


def add_calendar(df: pd.DataFrame, col: str = "date") -> pd.DataFrame:
    dates = pd.to_datetime(df[col]).dt.date
    cal = pd.DataFrame([calendar_features(d) for d in dates], index=df.index)
    return pd.concat([df, cal], axis=1)


DEMAND_FEATURES = ["weekday", "dom", "woy", "month", "holiday", "festival", "festival_mult", "post_festival", "monsoon",
                   "pin_code", "lag7", "lag14", "lag21", "lag28", "roll7", "roll28", "branch_code"]


def demand_frame(daily: pd.DataFrame) -> pd.DataFrame:
    """daily: columns date, branch, pin, parcels. Adds lag and rolling features per PIN (no leakage: shifted)."""
    df = daily.copy()
    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values(["pin", "date"]).reset_index(drop=True)
    g = df.groupby("pin")["parcels"]
    for k in (7, 14, 21, 28):
        df[f"lag{k}"] = g.shift(k)
    df["roll7"] = g.transform(lambda s: s.shift(1).rolling(7, min_periods=3).mean())
    df["roll28"] = g.transform(lambda s: s.shift(1).rolling(28, min_periods=7).mean())
    df = add_calendar(df.assign(date=df["date"].dt.date))
    df["pin_code"] = df["pin"].astype(int)
    df["branch_code"] = (df["branch"] == "BLR-001").astype(int)
    return df


SERVICE_FEATURES = ["cls_code", "units", "cod", "fragile", "gated", "window_code", "agent_code", "cust_deliveries", "cust_failures"]
TRAVEL_FEATURES = ["hour", "weekday", "monsoon", "festival", "zone_pair", "osrm_min", "km"]
RISK_FEATURES = ["attempt_no", "first_time", "cod", "gated", "pin_code", "window_code", "chosen", "pref_match", "cust_failures", "cust_deliveries", "cls_code", "weekday", "monsoon", "festival"]
NOSHOW_FEATURES = ["absent_prev", "absence_rate_90", "recent_absences", "festival", "monday_after_festival"]
RETURN_FEATURES = ["weekday", "pin_code", "deliv_lag1", "deliv_roll7", "deliv_roll14", "myn_share", "lag7", "festival"]
ANOMALY_FEATURES = ["success_rate", "gps_far_m", "manual_entries", "min_per_stop", "cod_variance"]


def encode_window(w: str | None) -> int:
    return {"W1": 1, "W2": 2, "W3": 3, "W4": 4}.get(w or "", 0)


def encode_class(c: str) -> int:
    return {"S": 1, "M": 2, "L": 3}.get(c, 1)


def leakage_check(train: pd.DataFrame, test: pd.DataFrame, date_col: str = "date") -> bool:
    """True when every training row is strictly before every holdout row."""
    return bool(pd.to_datetime(train[date_col]).max() < pd.to_datetime(test[date_col]).min())


def time_split(df: pd.DataFrame, holdout_days: int = 14, date_col: str = "date") -> tuple[pd.DataFrame, pd.DataFrame]:
    d = pd.to_datetime(df[date_col])
    cut = d.max() - pd.Timedelta(days=holdout_days - 1)
    return df[d < cut].copy(), df[d >= cut].copy()


def wape(y: np.ndarray, p: np.ndarray) -> float:
    return float(np.abs(y - p).sum() / max(np.abs(y).sum(), 1e-9))


def mape(y: np.ndarray, p: np.ndarray) -> float:
    y = np.asarray(y, dtype=float)
    p = np.asarray(p, dtype=float)
    m = y > 0
    return float(np.mean(np.abs(y[m] - p[m]) / y[m])) if m.any() else 0.0
