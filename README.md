# Trail — GPS Tracker

A personal location-tracking web app. Record your movements in the browser, connect a background
tracking app (OwnTracks / GPSLogger) for all-day tracking, and see your history on a map with
stats and AI-generated insights.

## Features

- **Timeline** — browse any day, see trips and stays on a map with distance, moving time and top speed
- **Record** — track yourself live in the browser (GPS + offline queue + wake lock)
- **Stats** — daily / hourly / weekday trends and frequent places
- **Insights** — AI summaries of your movement patterns (only aggregates are sent, never coordinates)
- **Connect** — ingest endpoints for OwnTracks (HTTP mode) and GPSLogger (custom URL), per-user secret token

## Data storage

Postgres (Neon) — locations, ingest tokens and AI insights are stored per user. Sign-in is handled
by Neon Auth.

## Background tracking setup

Open the **Connect** tab, copy your personal URL and paste it into:

- **OwnTracks** (iPhone/Android): HTTP mode, host = this app's domain, path `/api/ingest/owntracks/<token>`
- **GPSLogger** (Android): "Custom URL" logging, URL `https://<app-domain>/api/ingest/gpslogger/<token>?lat=%LAT&lon=%LON&acc=%ACC&alt=%ALT&spd=%SPD&batt=%BATT&timestamp=%TIMESTAMP`

## Development

```bash
bash start.sh        # Vite dev server + FastAPI (with /api proxy)
uv run python tests/test_geo.py          # geo analysis sanity tests
uv run python tests/seed_demo.py <user_id> [days] [tz]   # seed demo history
bunx --bun vite build                    # production build
```

## Structure

```
src/components/   Views (Timeline, Record, Stats, Insights, Connect) + TrackMap
src/hooks/        useRecorder — browser GPS recorder with offline queue
geo.py            GPS cleaning, stay/trip detection, aggregates
db.py             Postgres schema + engine
routes.py         FastAPI routes: auth, ingest, track, stats, insights
```
