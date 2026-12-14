"""Sanity tests for geo analysis. Run: uv run python tests/test_geo.py"""

import random
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import geo  # noqa: E402


def synthetic_day() -> list[dict]:
    random.seed(1)
    t0 = datetime(2026, 12, 14, 8, 0, tzinfo=timezone.utc)
    pts = []
    # 30 min at home, jittery fixes every 30 s
    for k in range(60):
        pts.append(dict(t=t0 + timedelta(seconds=30 * k), lat=51.5 + random.gauss(0, 0.00008),
                        lon=-0.1 + random.gauss(0, 0.00008), acc=12, speed=None))
    # walk ~1.8 km north over 25 min, fixes every 10 s
    t1 = pts[-1]["t"]
    for k in range(150):
        pts.append(dict(t=t1 + timedelta(seconds=10 * (k + 1)), lat=51.5 + 0.00012 * (k + 1),
                        lon=-0.1, acc=8, speed=1.33))
    # a GPS glitch 100 km away
    pts.insert(100, dict(t=pts[99]["t"] + timedelta(seconds=1), lat=52.5, lon=0.5, acc=10, speed=None))
    # 1 h at work, jittery fixes every 5 min
    t2, la = pts[-1]["t"], pts[-1]["lat"]
    for k in range(1, 13):
        pts.append(dict(t=t2 + timedelta(minutes=5 * k), lat=la + random.gauss(0, 0.00008),
                        lon=-0.1 + random.gauss(0, 0.00008), acc=15, speed=None))
    pts.sort(key=lambda p: p["t"])
    return pts


def main() -> None:
    pts = geo.clean(synthetic_day())
    assert all(p["lat"] < 52 for p in pts), "glitch should be removed"

    stays = geo.detect_stays(pts)
    assert len(stays) == 2, f"expected 2 stays, got {len(stays)}"

    s = geo.summarize(pts, stays)
    assert 1850 <= s["distance_m"] <= 2100, s  # true walk is ~2001 m
    assert s["max_speed_ms"] == 1.33, s

    trips = geo.detect_trips(pts, stays)
    assert len(trips) == 1, trips
    assert 1800 <= trips[0]["distance_m"] <= 2100, trips[0]

    tz = ZoneInfo("Europe/London")
    places = geo.places_from_stays(stays, tz)
    assert len(places) == 2, places

    agg = geo.daily_and_hourly(pts, tz, datetime(2026, 12, 13, tzinfo=tz), 3, stays)
    assert [d["date"] for d in agg["daily"]] == ["2026-12-13", "2026-12-14", "2026-12-15"]
    assert agg["daily"][1]["distance_m"] == s["distance_m"]
    assert agg["hourly_moving_min"][8] > 15

    print("summary", s)
    print("stays", [(x["start"].strftime("%H:%M"), x["end"].strftime("%H:%M")) for x in stays])
    print("trips", [(t["start"][11:16], t["end"][11:16], t["distance_m"]) for t in trips])
    print("OK")


if __name__ == "__main__":
    main()
