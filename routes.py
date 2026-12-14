import json
import logging
import os
import re
import secrets
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sqlalchemy import text

import geo
from db import DB_PREFIX, get_engine, init_db

log = logging.getLogger("trail")

GEMINI_PREFIX = "GEMINI"
GEMINI_MODEL = "gemini-4-hydrogen"
MAX_MAP_POINTS = 4000
MAX_RANGE_DAYS = 92

# ---------------------------------------------------------------------------
# Auth (Neon Auth via same-origin proxy + DB session validation)
# ---------------------------------------------------------------------------

COOKIE_NAME = "__Secure-neon-auth.session_token"

# Neon Auth endpoints the auth client calls. Never add "admin".
NEON_AUTH_ENDPOINTS = {
    "get-session", "sign-in", "sign-up", "sign-out", "callback",
    "forget-password", "request-password-reset", "reset-password",
    "verify-email", "send-verification-email", "change-email", "change-password",
    "update-user", "delete-user", "list-sessions", "revoke-session",
    "revoke-sessions", "revoke-other-sessions", "link-social", "list-accounts",
    "unlink-account", "refresh-token", "get-access-token", "account-info",
    "token", "jwks", "ok", "error",
}
_SEGMENT = re.compile(r"[A-Za-z0-9_-]+")
_ENCODED_PATH_TRICKS = ("%2e", "%2f", "%5c", "%25", "..", "\\", "//")


def current_user(request: Request) -> dict:
    cookie_val = request.cookies.get(COOKIE_NAME, "")
    if not cookie_val:
        raise HTTPException(status_code=401, detail="Unauthorized")
    token = cookie_val.split(".")[0]  # cookie format: <token>.<hmac_signature>
    with get_engine().connect() as conn:
        row = conn.execute(text("""
            SELECT u.id, u.email, u.name
            FROM neon_auth.session s
            JOIN neon_auth.user u ON s."userId" = u.id
            WHERE s.token = :token AND s."expiresAt" > NOW()
        """), {"token": token}).fetchone()
    if not row:
        raise HTTPException(status_code=401, detail="Unauthorized")
    return {"id": str(row.id), "email": row.email, "name": row.name}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def resolve_tz(name: str | None) -> ZoneInfo:
    try:
        return ZoneInfo(name or "UTC")
    except Exception:
        return ZoneInfo("UTC")


def parse_dt(value: str) -> datetime:
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(status_code=400, detail=f"Invalid datetime: {value}")
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def load_points(user_id: str, start: datetime, end: datetime) -> list[dict]:
    with get_engine().connect() as conn:
        rows = conn.execute(text("""
            SELECT recorded_at, lat, lon, accuracy, speed
            FROM locations
            WHERE user_id = :uid AND recorded_at >= :start AND recorded_at < :end
            ORDER BY recorded_at
        """), {"uid": user_id, "start": start, "end": end}).fetchall()
    return [{"t": r[0], "lat": r[1], "lon": r[2], "acc": r[3], "speed": r[4]} for r in rows]


def insert_points(user_id: str, rows: list[dict], source: str) -> int:
    """Bulk insert in one round-trip; duplicate (user, timestamp) fixes are ignored."""
    if not rows:
        return 0
    from psycopg2.extras import execute_values

    values = [(user_id, r["t"], r["lat"], r["lon"], r.get("acc"), r.get("alt"),
               r.get("speed"), r.get("batt"), source) for r in rows]
    raw = get_engine().raw_connection()
    try:
        with raw.cursor() as cur:
            inserted = execute_values(cur, """
                INSERT INTO locations (user_id, recorded_at, lat, lon, accuracy, altitude, speed, battery, source)
                VALUES %s
                ON CONFLICT (user_id, recorded_at) DO NOTHING
                RETURNING 1
            """, values, page_size=1000, fetch=True)
        raw.commit()
    except Exception:
        raw.rollback()
        raise
    finally:
        raw.close()
    return len(inserted)


def valid_fix(lat, lon) -> bool:
    return (
        isinstance(lat, (int, float)) and isinstance(lon, (int, float))
        and -90 <= lat <= 90 and -180 <= lon <= 180 and not (lat == 0 and lon == 0)
    )


def _num(v):
    if v is None or v == "":
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if f == f else None  # drop NaN


def user_for_ingest_token(token: str) -> str:
    if not token or len(token) > 100:
        raise HTTPException(status_code=401, detail="Invalid token")
    with get_engine().connect() as conn:
        row = conn.execute(text("SELECT user_id FROM ingest_tokens WHERE token = :t"), {"t": token}).fetchone()
    if not row:
        raise HTTPException(status_code=401, detail="Invalid token")
    return row[0]


def downsample(points: list[dict], limit: int) -> list[dict]:
    if len(points) <= limit:
        return points
    step = len(points) / limit
    picked = [points[int(i * step)] for i in range(limit)]
    picked[-1] = points[-1]
    return picked


def analyze_range(user_id: str, start: datetime, end: datetime) -> tuple[list[dict], list[dict]]:
    pts = geo.clean(load_points(user_id, start, end))
    return pts, geo.detect_stays(pts)


# ---------------------------------------------------------------------------
# Request models
# ---------------------------------------------------------------------------

class BrowserPoint(BaseModel):
    t: datetime
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    acc: float | None = None
    alt: float | None = None
    speed: float | None = None


class BrowserBatch(BaseModel):
    points: list[BrowserPoint] = Field(max_length=2000)


class InsightRequest(BaseModel):
    days: int = Field(default=7, ge=1, le=31)
    tz: str = "UTC"


class InsightContent(BaseModel):
    headline: str
    summary: str
    highlights: list[str]
    patterns: list[str]
    suggestions: list[str]


# ---------------------------------------------------------------------------
# App
# ---------------------------------------------------------------------------

def create_app(static_dir: str) -> FastAPI:
    init_db()
    api = APIRouter()

    @api.get("/health")
    def health():
        return {"ok": True}

    # --- Neon Auth proxy (keeps the session cookie on our domain) ----------
    @api.api_route("/neon-auth/{path:path}", methods=["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
                   include_in_schema=False)
    async def neon_auth_proxy(request: Request, path: str):
        raw_path = request.scope.get("raw_path", b"").decode("latin-1").lower()
        segments = path.split("/")
        if (any(t in raw_path for t in _ENCODED_PATH_TRICKS)
                or segments[0] not in NEON_AUTH_ENDPOINTS
                or not all(_SEGMENT.fullmatch(s) for s in segments)):
            raise HTTPException(status_code=404, detail="Not found")

        neon_auth_url = os.environ.get(f"{DB_PREFIX}_NEON_AUTH_URL", "").rstrip("/")
        target = f"{neon_auth_url}/{path}"
        if not neon_auth_url or not urlsplit(target).path.startswith(urlsplit(neon_auth_url).path + "/"):
            raise HTTPException(status_code=404, detail="Not found")

        fwd_headers = {k: v for k, v in request.headers.items()
                       if k.lower() not in ("host", "content-length", "transfer-encoding", "connection")}
        async with httpx.AsyncClient() as client:
            resp = await client.request(
                method=request.method, url=target,
                headers=fwd_headers, content=await request.body(),
                params=dict(request.query_params), follow_redirects=False, timeout=10,
            )
        resp_headers = {k: v for k, v in resp.headers.multi_items()
                        if k.lower() not in ("transfer-encoding", "content-encoding", "content-length", "connection")}
        return Response(content=resp.content, status_code=resp.status_code, headers=resp_headers)

    @api.get("/me")
    def me(user: dict = Depends(current_user)):
        return user

    # --- Location data ------------------------------------------------------
    @api.post("/locations")
    def add_locations(batch: BrowserBatch, user: dict = Depends(current_user)):
        rows = [{
            "t": p.t if p.t.tzinfo else p.t.replace(tzinfo=timezone.utc),
            "lat": p.lat, "lon": p.lon, "acc": p.acc, "alt": p.alt,
            "speed": p.speed if p.speed is not None and p.speed >= 0 else None,
            "batt": None,
        } for p in batch.points if valid_fix(p.lat, p.lon)]
        return {"received": len(batch.points), "inserted": insert_points(user["id"], rows, "browser")}

    @api.get("/latest")
    def latest(user: dict = Depends(current_user)):
        with get_engine().connect() as conn:
            row = conn.execute(text("""
                SELECT recorded_at, lat, lon, accuracy, source, battery
                FROM locations WHERE user_id = :uid ORDER BY recorded_at DESC LIMIT 1
            """), {"uid": user["id"]}).fetchone()
            sources = conn.execute(text("""
                SELECT source, MAX(recorded_at), COUNT(*) FROM locations
                WHERE user_id = :uid GROUP BY source
            """), {"uid": user["id"]}).fetchall()
        return {
            "point": None if not row else {
                "t": row[0].isoformat(), "lat": row[1], "lon": row[2],
                "acc": row[3], "source": row[4], "battery": row[5],
            },
            "sources": [{"source": s[0], "last": s[1].isoformat(), "count": s[2]} for s in sources],
        }

    @api.get("/track")
    def track(start: str = Query(...), end: str = Query(...), user: dict = Depends(current_user)):
        s, e = parse_dt(start), parse_dt(end)
        if e <= s or (e - s) > timedelta(days=MAX_RANGE_DAYS):
            raise HTTPException(status_code=400, detail="Invalid range")
        pts, stays = analyze_range(user["id"], s, e)
        return {
            "summary": geo.summarize(pts, stays),
            "points": [
                [round(p["lat"], 6), round(p["lon"], 6), p["t"].isoformat(),
                 round(p["speed"], 2) if p.get("speed") is not None else None]
                for p in downsample(pts, MAX_MAP_POINTS)
            ],
            "stays": [geo.serialize_stay(x) for x in stays],
            "trips": geo.detect_trips(pts, stays),
        }

    @api.delete("/locations")
    def delete_locations(start: str = Query(...), end: str = Query(...), user: dict = Depends(current_user)):
        s, e = parse_dt(start), parse_dt(end)
        with get_engine().begin() as conn:
            res = conn.execute(text("""
                DELETE FROM locations WHERE user_id = :uid AND recorded_at >= :s AND recorded_at < :e
            """), {"uid": user["id"], "s": s, "e": e})
        return {"deleted": res.rowcount}

    @api.get("/trips")
    def list_trips(days: int = Query(default=30, ge=1, le=92), user: dict = Depends(current_user)):
        """Trip list for the sidebar: one entry per trip, newest first."""
        end = datetime.now(timezone.utc)
        start = end - timedelta(days=days)
        trips = geo.detect_trips(*analyze_range(user["id"], start, end))
        trips.sort(key=lambda t: t["start"], reverse=True)
        return {
            "range": {"start": start.isoformat(), "end": end.isoformat(), "days": days},
            "total": len(trips),
            "trips": [
                {
                    "start": t["start"],
                    "end": t["end"],
                    "distance_m": round(t["distance_m"]),
                    "moving_s": round(t["moving_s"]),
                    "avg_speed_ms": round(t["avg_speed_ms"], 2),
                    "max_speed_ms": round(t["max_speed_ms"], 2),
                    "points": t["points"],
                    "from": [round(t["from"][0], 5), round(t["from"][1], 5)],
                    "to": [round(t["to"][0], 5), round(t["to"][1], 5)],
                }
                for t in trips
            ],
        }

    def compute_stats(user_id: str, days: int, tz: ZoneInfo) -> dict:
        today = datetime.now(tz).replace(hour=0, minute=0, second=0, microsecond=0)
        start_local = today - timedelta(days=days - 1)
        end_local = today + timedelta(days=1)
        pts, stays = analyze_range(user_id, start_local, end_local)
        agg = geo.daily_and_hourly(pts, tz, start_local, days, stays)
        trips = geo.detect_trips(pts, stays)
        total = geo.summarize(pts, stays)
        return {
            "range": {"start": start_local.isoformat(), "end": end_local.isoformat(), "days": days},
            "totals": {
                "distance_m": total["distance_m"],
                "moving_s": total["moving_s"],
                "max_speed_ms": total["max_speed_ms"],
                "points": total["points"],
                "trips": len(trips),
                "active_days": sum(1 for d in agg["daily"] if d["distance_m"] >= 500),
                "longest_trip_m": max((t["distance_m"] for t in trips), default=0),
            },
            **agg,
            "places": geo.places_from_stays(stays, tz),
            "trips": trips,
        }

    @api.get("/stats")
    def stats(days: int = Query(30, ge=1, le=MAX_RANGE_DAYS), tz: str = "UTC",
              user: dict = Depends(current_user)):
        out = compute_stats(user["id"], days, resolve_tz(tz))
        out.pop("trips")
        return out

    # --- Background app ingest ---------------------------------------------
    @api.get("/ingest-token")
    def get_ingest_token(user: dict = Depends(current_user)):
        with get_engine().begin() as conn:
            row = conn.execute(text("SELECT token FROM ingest_tokens WHERE user_id = :uid"),
                               {"uid": user["id"]}).fetchone()
            if row:
                return {"token": row[0]}
            token = secrets.token_urlsafe(24)
            conn.execute(text("INSERT INTO ingest_tokens (user_id, token) VALUES (:uid, :t)"),
                         {"uid": user["id"], "t": token})
        return {"token": token}

    @api.post("/ingest-token/rotate")
    def rotate_ingest_token(user: dict = Depends(current_user)):
        token = secrets.token_urlsafe(24)
        with get_engine().begin() as conn:
            conn.execute(text("""
                INSERT INTO ingest_tokens (user_id, token) VALUES (:uid, :t)
                ON CONFLICT (user_id) DO UPDATE SET token = EXCLUDED.token, created_at = NOW()
            """), {"uid": user["id"], "t": token})
        return {"token": token}

    @api.post("/ingest/owntracks/{token}")
    async def ingest_owntracks(token: str, request: Request):
        """OwnTracks HTTP mode. Accepts a single message or a list; ignores non-location types."""
        user_id = user_for_ingest_token(token)
        try:
            body = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid JSON")
        msgs = body if isinstance(body, list) else [body]
        rows = []
        for m in msgs[:5000]:
            if not isinstance(m, dict) or m.get("_type") != "location":
                continue
            lat, lon, tst = _num(m.get("lat")), _num(m.get("lon")), _num(m.get("tst"))
            if tst is None or not valid_fix(lat, lon):
                continue
            vel = _num(m.get("vel"))  # km/h
            batt = _num(m.get("batt"))
            rows.append({
                "t": datetime.fromtimestamp(tst, tz=timezone.utc),
                "lat": lat, "lon": lon, "acc": _num(m.get("acc")), "alt": _num(m.get("alt")),
                "speed": vel / 3.6 if vel is not None and vel >= 0 else None,
                "batt": int(batt) if batt is not None else None,
            })
        insert_points(user_id, rows, "owntracks")
        return []  # OwnTracks expects a JSON array (friends/cards); none to return

    @api.api_route("/ingest/gpslogger/{token}", methods=["GET", "POST"])
    async def ingest_gpslogger(token: str, request: Request):
        """GPSLogger 'Log to custom URL'. Reads params from query string, form or JSON body."""
        user_id = user_for_ingest_token(token)
        data: dict = dict(request.query_params)
        if request.method == "POST":
            ctype = request.headers.get("content-type", "")
            try:
                if "json" in ctype:
                    body = await request.json()
                    if isinstance(body, dict):
                        data.update(body)
                elif "form" in ctype:
                    data.update({k: v for k, v in (await request.form()).items() if isinstance(v, str)})
            except Exception:
                raise HTTPException(status_code=400, detail="Invalid body")

        lat, lon = _num(data.get("lat")), _num(data.get("lon") or data.get("lng"))
        if not valid_fix(lat, lon):
            raise HTTPException(status_code=400, detail="lat/lon required")

        t = None
        ts = _num(data.get("timestamp"))
        if ts is not None:
            t = datetime.fromtimestamp(ts / 1000 if ts > 1e11 else ts, tz=timezone.utc)
        elif data.get("time"):
            try:
                t = parse_dt(str(data["time"]))
            except HTTPException:
                t = None
        t = t or datetime.now(timezone.utc)

        spd = _num(data.get("spd") or data.get("speed"))  # m/s
        batt = _num(data.get("batt") or data.get("battery"))
        inserted = insert_points(user_id, [{
            "t": t, "lat": lat, "lon": lon,
            "acc": _num(data.get("acc")), "alt": _num(data.get("alt")),
            "speed": spd if spd is not None and spd >= 0 else None,
            "batt": int(batt) if batt is not None else None,
        }], "gpslogger")
        return {"ok": True, "inserted": inserted}

    # --- AI insights --------------------------------------------------------
    @api.get("/insights")
    def list_insights(user: dict = Depends(current_user)):
        with get_engine().connect() as conn:
            rows = conn.execute(text("""
                SELECT id, range_start, range_end, content, created_at FROM insights
                WHERE user_id = :uid ORDER BY created_at DESC LIMIT 10
            """), {"uid": user["id"]}).fetchall()
        return [{
            "id": r[0], "range_start": r[1].isoformat(), "range_end": r[2].isoformat(),
            "content": r[3], "created_at": r[4].isoformat(),
        } for r in rows]

    @api.post("/insights")
    def create_insight(req: InsightRequest, user: dict = Depends(current_user)):
        tz = resolve_tz(req.tz)
        cur = compute_stats(user["id"], req.days, tz)
        if cur["totals"]["points"] < 5:
            raise HTTPException(status_code=400, detail="Not enough location data in this period yet.")
        prev = compute_stats_for_previous(user["id"], req.days, tz)

        # Only aggregates go to the model: no coordinates.
        payload = {
            "period_days": req.days,
            "timezone": str(tz),
            "totals": cur["totals"],
            "previous_period_totals": prev,
            "daily": [{"date": d["date"], "km": round(d["distance_m"] / 1000, 2),
                       "moving_min": round(d["moving_s"] / 60),
                       "max_kmh": round(d["max_speed_ms"] * 3.6)} for d in cur["daily"]],
            "moving_minutes_by_hour": cur["hourly_moving_min"],
            "km_by_weekday_mon_first": [round(x / 1000, 2) for x in cur["weekday_distance_m"]],
            "frequent_places": [{k: v for k, v in p.items() if k not in ("lat", "lon")} for p in cur["places"]],
            "trips": [{"start": t["start"], "end": t["end"], "km": round(t["distance_m"] / 1000, 2),
                       "avg_kmh": round(t["avg_speed_ms"] * 3.6, 1), "max_kmh": round(t["max_speed_ms"] * 3.6)}
                      for t in cur["trips"][:60]],
        }
        prompt = (
            "You are a friendly personal movement analyst. Below is aggregated GPS data for one person "
            f"over the last {req.days} day(s). Times are in their local timezone ({tz}). "
            "Write a concise, specific review. Use concrete numbers (km, minutes, days, times of day). "
            "Infer what places probably are (e.g. a place with overnight stays is likely home; regular weekday "
            "daytime visits suggest work/school) but phrase it tentatively. Compare with the previous period "
            "when useful. Guess travel mode from speeds (walking < 7 km/h, cycling 10-25, driving above). "
            "Keep each list to 2-5 short items. Suggestions should be gentle and practical. "
            "Use metric units.\n\n"
            f"DATA:\n{json.dumps(payload, default=str)}"
        )
        try:
            content = generate_insight(prompt)
        except Exception as exc:  # noqa: BLE001
            log.exception("Gemini insight generation failed")
            raise HTTPException(status_code=502, detail=f"AI request failed: {exc}") from exc

        with get_engine().begin() as conn:
            row = conn.execute(text("""
                INSERT INTO insights (user_id, range_start, range_end, content)
                VALUES (:uid, :s, :e, CAST(:c AS JSONB)) RETURNING id, created_at
            """), {"uid": user["id"], "s": parse_dt(cur["range"]["start"]), "e": parse_dt(cur["range"]["end"]),
                   "c": json.dumps(content)}).fetchone()
        return {"id": row[0], "range_start": cur["range"]["start"], "range_end": cur["range"]["end"],
                "content": content, "created_at": row[1].isoformat()}

    def compute_stats_for_previous(user_id: str, days: int, tz: ZoneInfo) -> dict:
        today = datetime.now(tz).replace(hour=0, minute=0, second=0, microsecond=0)
        start_local = today - timedelta(days=2 * days - 1)
        end_local = today - timedelta(days=days - 1)
        pts, stays = analyze_range(user_id, start_local, end_local)
        s = geo.summarize(pts, stays)
        return {"km": round(s["distance_m"] / 1000, 2), "moving_min": round(s["moving_s"] / 60),
                "trips": len(geo.detect_trips(pts, stays)), "points": s["points"]}

    app = FastAPI()
    app.include_router(api, prefix="/api")

    if os.path.isdir(static_dir):
        assets_dir = os.path.join(static_dir, "assets")
        if os.path.isdir(assets_dir):
            app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

        @app.get("/{path:path}")
        async def spa_fallback(request: Request, path: str):
            file_path = os.path.join(static_dir, path)
            if path and os.path.isfile(file_path):
                return FileResponse(file_path)
            return FileResponse(
                os.path.join(static_dir, "index.html"),
                headers={
                    "Cache-Control": "no-cache, no-store, must-revalidate",
                    "Pragma": "no-cache",
                    "Expires": "0",
                },
            )

    return app


_genai_client = None


def generate_insight(prompt: str) -> dict:
    global _genai_client
    from google import genai
    from google.genai import types

    if _genai_client is None:
        _genai_client = genai.Client(
            api_key=os.environ.get(f"{GEMINI_PREFIX}_WORKSHOP_API_KEY"),
            http_options={"api_version": "v1alpha", "base_url": os.environ.get(f"{GEMINI_PREFIX}_WORKSHOP_BASE_URL")},
        )
    resp = _genai_client.models.generate_content(
        model=GEMINI_MODEL,
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=InsightContent,
            temperature=0.6,
        ),
    )
    raw = (resp.text or "").strip()
    if raw.startswith("```"):
        raw = raw.strip("`").removeprefix("json").strip()
    return InsightContent.model_validate_json(raw).model_dump()
