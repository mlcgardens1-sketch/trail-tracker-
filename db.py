"""Database engine + schema for Trail."""

import os

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine

DB_PREFIX = "DBC222237E"

_engine: Engine | None = None


def get_engine() -> Engine:
    global _engine
    if _engine is None:
        url = os.environ.get(f"{DB_PREFIX}_DATABASE_URL")
        if not url:
            raise RuntimeError(f"{DB_PREFIX}_DATABASE_URL is not set")
        # SQLAlchemy 2.1 defaults to psycopg3; we ship psycopg2.
        for scheme in ("postgresql://", "postgres://"):
            if url.startswith(scheme):
                url = "postgresql+psycopg2://" + url[len(scheme):]
                break
        # Neon closes idle connections; pre_ping keeps the pool healthy.
        _engine = create_engine(url, pool_pre_ping=True, pool_size=5, max_overflow=5, pool_recycle=300)
    return _engine


SCHEMA = [
    """
    CREATE TABLE IF NOT EXISTS locations (
        id BIGSERIAL PRIMARY KEY,
        user_id TEXT NOT NULL,
        recorded_at TIMESTAMPTZ NOT NULL,
        lat DOUBLE PRECISION NOT NULL,
        lon DOUBLE PRECISION NOT NULL,
        accuracy REAL,
        altitude REAL,
        speed REAL,
        battery SMALLINT,
        source TEXT NOT NULL DEFAULT 'browser',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    """,
    # One fix per user per instant; resent points from background apps are ignored.
    "CREATE UNIQUE INDEX IF NOT EXISTS locations_user_time_uq ON locations (user_id, recorded_at)",
    """
    CREATE TABLE IF NOT EXISTS ingest_tokens (
        user_id TEXT PRIMARY KEY,
        token TEXT NOT NULL UNIQUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS insights (
        id BIGSERIAL PRIMARY KEY,
        user_id TEXT NOT NULL,
        range_start TIMESTAMPTZ NOT NULL,
        range_end TIMESTAMPTZ NOT NULL,
        content JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    """,
    "CREATE INDEX IF NOT EXISTS insights_user_created_idx ON insights (user_id, created_at DESC)",
]


def init_db() -> None:
    with get_engine().begin() as conn:
        for stmt in SCHEMA:
            conn.execute(text(stmt))
