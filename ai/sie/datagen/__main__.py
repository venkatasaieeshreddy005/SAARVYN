"""python -m sie.datagen --seed 2026 --days 90 --anchor today --out data/seed"""
from __future__ import annotations

import argparse
import sys
from datetime import date
from pathlib import Path

from sie.datagen.generator import generate, sanity_checks, write
from sie.timeutil import today_ist


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="sie.datagen")
    ap.add_argument("--seed", type=int, default=2026)
    ap.add_argument("--days", type=int, default=90)
    ap.add_argument("--anchor", default="today")
    ap.add_argument("--out", default="data/seed")
    a = ap.parse_args(argv)
    anchor = today_ist() if a.anchor == "today" else date.fromisoformat(a.anchor)
    res = generate(seed=a.seed, days=a.days, anchor=anchor)
    errors = sanity_checks(res)
    counts = write(res, Path(a.out))
    print(f"anchor {anchor} seed {a.seed}: " + ", ".join(f"{k} {v}" for k, v in counts.items()))
    if errors:
        print("sanity check failures:\n" + "\n".join(errors[:20]), file=sys.stderr)
        return 1
    print("sanity checks: ok")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
