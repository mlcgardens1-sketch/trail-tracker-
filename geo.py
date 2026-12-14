"""GPS track analysis: cleaning, distance, stops (stay points), trips, aggregates.

Points are dicts: {"t": aware datetime, "lat": float, "lon": float,
                   "acc": float|None, "speed": float|None (m/s)}
and must be sorted by "t".
"""

from __future__ import annotations

import math
from collections import defaultdict
from datetime import datetime, timedelta, tzinfo

EARTH_R = 6_371_000.0

MAX_ACCURACY_M = 200.0        # drop fixes worse than this
SPIKE_SPEED_MS = 90.0         # ~324 km/h: a point reached and left faster than this is a glitch
MAX_PLAUSIBLE_MS = 300.0      # anything faster is junk (allows flights)
MOVING_SPEED_MS = 0.4         # below this a transition counts as standing still
MAX_MOVING_GAP_S = 15 * 60    # longer gaps don't count as moving time
STAY_RADIUS_M = 150.0
STAY_CORE_M = 60.0
STAY_MIN_S = 10 * 60
TRIP_SPLIT_GAP_S = 30 * 60
TRIP_MIN_DISTANCE_M = 200.0
PLACE_MERGE_M = 200.0
WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def haversine(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_R * math.asin(min(1.0, math.sqrt(a)))


def _dist(a: dict, b: dict) -> float:
    return haversine(a["lat"], a["lon"], b["lat"], b["lon"])


def _dt(a: dict, b: dict) -> float:
    return (b["t"] - a["t"]).total_seconds()


def _speed(a: dict, b: dict) -> float:
    dt = _dt(a, b)
    return _dist(a, b) / dt if dt > 0 else math.inf


def clean(points: list[dict]) -> list[dict]:
    """Drop inaccurate fixes and isolated spikes (A -> far away -> back near A)."""
    pts = [p for p in points if p.get("acc") is None or p["acc"] <= MAX_ACCURACY_M]
    if len(pts) < 3:
        return pts
    out = [pts[0]]
    for i in range(1, len(pts) - 1):
        prev, cur, nxt = out[-1], pts[i], pts[i + 1]
        if (
            _speed(prev, cur) > SPIKE_SPEED_MS
            and _speed(cur, nxt) > SPIKE_SPEED_MS
            and _speed(prev, nxt) <= SPIKE_SPEED_MS
        ):
            continue
        out.append(cur)
    out.append(pts[-1])
    return out


def transitions(points: list[dict], stays: list[dict] | None = None) -> list[dict]:
    """Anchor-based movement transitions that suppress stationary GPS jitter.

    A new anchor is only set once the position moves beyond the noise threshold
    of the previous anchor, so a phone lying on a desk doesn't accumulate distance.
    Movement inside a detected stay is ignored entirely.
    """
    if len(points) < 2:
        return []
    stays = stays or []
    si = 0  # pointer into stays (both lists are chronological)
    out = []
    anchor = points[0]
    for p in points[1:]:
        d = _dist(anchor, p)
        acc = max(anchor.get("acc") or 10.0, p.get("acc") or 10.0)
        threshold = max(15.0, min(75.0, 1.5 * acc))
        if d < threshold:
            continue
        dt = _dt(anchor, p)
        if dt <= 0 or d / dt > MAX_PLAUSIBLE_MS:
            continue
        while si < len(stays) and stays[si]["end"] < anchor["t"]:
            si += 1
        if si < len(stays) and stays[si]["start"] <= anchor["t"] and p["t"] <= stays[si]["end"]:
            anchor = p
            continue
        speed = d / dt
        out.append({
            "start": anchor["t"],
            "end": p["t"],
            "distance": d,
            "seconds": dt,
            "moving": speed >= MOVING_SPEED_MS and dt <= MAX_MOVING_GAP_S,
            "speed": speed,
        })
        anchor = p
    return out


def summarize(points: list[dict], stays: list[dict] | None = None) -> dict:
    trans = transitions(points, stays)
    distance = sum(t["distance"] for t in trans)
    moving_s = sum(t["seconds"] for t in trans if t["moving"])

    reported = [
        p["speed"] for p in points
        if p.get("speed") is not None and 0 <= p["speed"] <= MAX_PLAUSIBLE_MS
        and (p.get("acc") is None or p["acc"] <= 50)
    ]
    if reported:
        max_speed = max(reported)
    else:
        seg = [t["speed"] for t in trans if t["moving"] and t["seconds"] >= 10]
        max_speed = max(seg) if seg else 0.0

    return {
        "distance_m": round(distance, 1),
        "moving_s": round(moving_s),
        "max_speed_ms": round(max_speed, 2),
        "avg_speed_ms": round(distance / moving_s, 2) if moving_s > 0 else 0.0,
        "points": len(points),
        "start": points[0]["t"].isoformat() if points else None,
        "end": points[-1]["t"].isoformat() if points else None,
    }


def detect_stays(points: list[dict]) -> list[dict]:
    """Classic stay-point detection: stayed within STAY_RADIUS_M for >= STAY_MIN_S."""
    stays = []
    n = len(points)
    i = 0
    while i < n:
        j = i + 1
        while j < n and _dist(points[i], points[j]) <= STAY_RADIUS_M:
            j += 1
        span = _dt(points[i], points[j - 1])
        if span >= STAY_MIN_S:
            stays.append(_make_stay(points, i, j - 1))
            i = j
        else:
            i += 1
    return _merge_adjacent_stays(points, stays)


def _make_stay(points: list[dict], i0: int, i1: int) -> dict:
    # Trim approach/departure points: the radius test admits the last ~150 m of
    # walking in and the first ~150 m walking out, which are really travel.
    def centroid(a: int, b: int) -> tuple[float, float]:
        g = points[a:b + 1]
        return sum(p["lat"] for p in g) / len(g), sum(p["lon"] for p in g) / len(g)

    for _ in range(3):
        clat, clon = centroid(i0, i1)
        while i1 - i0 > 1 and haversine(clat, clon, points[i0]["lat"], points[i0]["lon"]) > STAY_CORE_M:
            i0 += 1
        while i1 - i0 > 1 and haversine(clat, clon, points[i1]["lat"], points[i1]["lon"]) > STAY_CORE_M:
            i1 -= 1
    group = points[i0:i1 + 1]
    return {
        "lat": sum(p["lat"] for p in group) / len(group),
        "lon": sum(p["lon"] for p in group) / len(group),
        "start": points[i0]["t"],
        "end": points[i1]["t"],
        "seconds": _dt(points[i0], points[i1]),
        "i0": i0,
        "i1": i1,
    }


def _merge_adjacent_stays(points: list[dict], stays: list[dict]) -> list[dict]:
    """Join consecutive stays at the same spot when nothing in between left the area
    (GPS noise can otherwise split one long stay into several)."""
    if not stays:
        return stays
    merged = [stays[0]]
    for s in stays[1:]:
        prev = merged[-1]
        if haversine(prev["lat"], prev["lon"], s["lat"], s["lon"]) <= STAY_RADIUS_M:
            between = points[prev["i1"]:s["i0"] + 1]
            if all(haversine(prev["lat"], prev["lon"], p["lat"], p["lon"]) <= 2 * STAY_RADIUS_M for p in between):
                merged[-1] = _make_stay(points, prev["i0"], s["i1"])
                continue
        merged.append(s)
    return merged


def detect_trips(points: list[dict], stays: list[dict]) -> list[dict]:
    """Trips are the stretches between stays, also split on long data gaps."""
    if len(points) < 2:
        return []
    # Index ranges that are NOT inside a stay (inclusive of departure/arrival points).
    ranges = []
    cursor = 0
    for s in stays:
        if s["i0"] > cursor:
            ranges.append((cursor, s["i0"]))
        cursor = s["i1"]
    if cursor < len(points) - 1:
        ranges.append((cursor, len(points) - 1))

    trips = []
    for a, b in ranges:
        seg_start = a
        for k in range(a + 1, b + 1):
            if _dt(points[k - 1], points[k]) > TRIP_SPLIT_GAP_S:
                trips.append((seg_start, k - 1))
                seg_start = k
        trips.append((seg_start, b))

    out = []
    for a, b in trips:
        seg = points[a:b + 1]
        if len(seg) < 2:
            continue
        s = summarize(seg, stays)
        if s["distance_m"] < TRIP_MIN_DISTANCE_M:
            continue
        out.append({**s, "from": [seg[0]["lat"], seg[0]["lon"]], "to": [seg[-1]["lat"], seg[-1]["lon"]]})
    return out


def serialize_stay(s: dict) -> dict:
    return {
        "lat": round(s["lat"], 6),
        "lon": round(s["lon"], 6),
        "start": s["start"].isoformat(),
        "end": s["end"].isoformat(),
        "seconds": round(s["seconds"]),
    }


def daily_and_hourly(points: list[dict], tz: tzinfo, start_local: datetime, days: int,
                     stays: list[dict] | None = None) -> dict:
    """Per-local-day summaries and moving-minutes by hour of day / weekday."""
    by_day: dict[str, list[dict]] = defaultdict(list)
    for p in points:
        by_day[p["t"].astimezone(tz).date().isoformat()].append(p)

    daily = []
    for k in range(days):
        day = (start_local + timedelta(days=k)).date().isoformat()
        pts = by_day.get(day, [])
        s = summarize(pts, stays) if pts else {"distance_m": 0, "moving_s": 0, "max_speed_ms": 0, "points": 0}
        daily.append({
            "date": day,
            "distance_m": s["distance_m"],
            "moving_s": s["moving_s"],
            "max_speed_ms": s["max_speed_ms"],
            "points": s["points"],
        })

    hourly = [0.0] * 24
    weekday = [0.0] * 7
    for t in transitions(points, stays):
        if not t["moving"]:
            continue
        local = t["start"].astimezone(tz)
        hourly[local.hour] += t["seconds"] / 60
        weekday[local.weekday()] += t["distance"]

    return {
        "daily": daily,
        "hourly_moving_min": [round(h, 1) for h in hourly],
        "weekday_distance_m": [round(w) for w in weekday],
    }


def places_from_stays(stays: list[dict], tz: tzinfo, limit: int = 8) -> list[dict]:
    """Greedily merge stays into recurring places, ranked by total time spent."""
    places: list[dict] = []
    for s in stays:
        for pl in places:
            if haversine(pl["lat"], pl["lon"], s["lat"], s["lon"]) <= PLACE_MERGE_M:
                break
        else:
            pl = {"lat": s["lat"], "lon": s["lon"], "seconds": 0.0, "visits": 0,
                  "start_hours": [], "weekdays": set(), "overnight": 0}
            places.append(pl)
        pl["seconds"] += s["seconds"]
        pl["visits"] += 1
        ls, le = s["start"].astimezone(tz), s["end"].astimezone(tz)
        pl["start_hours"].append(ls.hour)
        pl["weekdays"].add(WEEKDAYS[ls.weekday()])
        if ls.date() != le.date() or ls.hour >= 22 or le.hour <= 5:
            pl["overnight"] += 1

    places.sort(key=lambda p: p["seconds"], reverse=True)
    out = []
    for idx, pl in enumerate(places[:limit], start=1):
        hours = sorted(pl["start_hours"])
        out.append({
            "label": f"Place {idx}",
            "lat": round(pl["lat"], 4),
            "lon": round(pl["lon"], 4),
            "total_hours": round(pl["seconds"] / 3600, 1),
            "visits": pl["visits"],
            "median_arrival_hour": hours[len(hours) // 2] if hours else None,
            "weekdays": sorted(pl["weekdays"], key=WEEKDAYS.index),
            "overnight_stays": pl["overnight"],
        })
    return out
