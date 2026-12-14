"""Seed synthetic GPS history for a user (dev/testing only).

Usage: uv run python tests/seed_demo.py <user_id> [days] [tz]
"""

import math
import random
import sys
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from routes import insert_points  # noqa: E402

HOME = (51.4613, -0.1156)     # Brixton-ish
WORK = (51.5145, -0.0890)     # City-ish
GYM = (51.4700, -0.1050)
PARK = (51.4440, -0.1500)     # Clapham Common-ish


def stay(rows, start, end, at, every_s=300):
    t = start
    while t < end:
        rows.append(dict(t=t, lat=at[0] + random.gauss(0, 0.00007), lon=at[1] + random.gauss(0, 0.0001),
                         acc=random.uniform(8, 25), alt=None, speed=0.0, batt=None))
        t += timedelta(seconds=every_s)


def move(rows, start, a, b, kmh, every_s=20):
    """Travel from a to b along a slightly curved path; returns arrival time."""
    dlat, dlon = b[0] - a[0], b[1] - a[1]
    dist = math.hypot(dlat * 111_000, dlon * 69_000) * 1.25  # road factor
    secs = dist / (kmh / 3.6)
    n = max(2, int(secs / every_s))
    bend = random.uniform(-0.15, 0.15)
    for k in range(n + 1):
        f = k / n
        off = math.sin(f * math.pi) * bend
        lat = a[0] + dlat * f - dlon * off * 0.3
        lon = a[1] + dlon * f + dlat * off * 0.3
        spd = (kmh / 3.6) * random.uniform(0.6, 1.25) if 0 < k < n else 0.5
        rows.append(dict(t=start + timedelta(seconds=secs * f), lat=lat, lon=lon,
                         acc=random.uniform(4, 12), alt=None, speed=spd, batt=None))
    return start + timedelta(seconds=secs)


def main():
    user_id = sys.argv[1]
    days = int(sys.argv[2]) if len(sys.argv) > 2 else 10
    tz = ZoneInfo(sys.argv[3] if len(sys.argv) > 3 else "Europe/London")
    random.seed(42)
    today = datetime.now(tz).replace(hour=0, minute=0, second=0, microsecond=0)
    rows = []
    for d in range(days, 0, -1):
        day = today - timedelta(days=d)
        h = lambda hh, mm=0: day + timedelta(hours=hh, minutes=mm + random.randint(-10, 10))  # noqa: E731
        if day.weekday() < 5:
            stay(rows, day, h(8), HOME)
            arr = move(rows, h(8, 5), HOME, WORK, kmh=random.choice([16, 18, 30]))
            stay(rows, arr, h(17, 30), WORK)
            if day.weekday() in (1, 3):
                arr = move(rows, h(17, 35), WORK, GYM, kmh=17)
                stay(rows, arr, h(19, 30), GYM)
                arr = move(rows, h(19, 35), GYM, HOME, kmh=5)
            else:
                arr = move(rows, h(17, 35), WORK, HOME, kmh=17)
            stay(rows, arr, day + timedelta(days=1), HOME)
        else:
            stay(rows, day, h(10, 30), HOME)
            arr = move(rows, h(10, 35), HOME, PARK, kmh=5)
            arr = move(rows, arr + timedelta(minutes=5), PARK, (PARK[0] - 0.01, PARK[1] + 0.01), kmh=9)
            stay(rows, arr, arr + timedelta(hours=1), (PARK[0] - 0.01, PARK[1] + 0.01))
            arr = move(rows, arr + timedelta(hours=1, minutes=5), (PARK[0] - 0.01, PARK[1] + 0.01), HOME, kmh=5)
            stay(rows, arr, day + timedelta(days=1), HOME)
    n = 0
    for i in range(0, len(rows), 2000):
        n += insert_points(user_id, rows[i:i + 2000], "demo")
    print(f"generated {len(rows)} points, inserted {n}")


if __name__ == "__main__":
    main()
