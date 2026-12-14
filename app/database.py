"""Database engine and session setup.

Locally this is a SQLite file. The live site sets DATABASE_URL to a Postgres
database, because Vercel runs the app as short-lived functions that can't keep
a file between requests.
"""

import os
from collections.abc import Iterator

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

DATABASE_URL = os.environ.get("DATABASE_URL", "sqlite:///./housekeeping.db")

if DATABASE_URL.startswith("sqlite"):
    # FastAPI runs sync routes in a thread pool, so SQLite must allow other threads.
    engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
else:
    # Hosts hand out "postgres://..." URLs; SQLAlchemy needs to be told to use psycopg.
    url = DATABASE_URL.replace("postgres://", "postgresql://", 1).replace("postgresql://", "postgresql+psycopg://", 1)
    # pre_ping replaces connections the database closed while the function was idle.
    engine = create_engine(url, pool_pre_ping=True)

SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def get_db() -> Iterator[Session]:
    with SessionLocal() as db:
        yield db
