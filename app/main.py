"""App entry point: one process serves the board page and the JSON API.

Run with: uvicorn app.main:app --reload
"""

import hashlib
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from sqlalchemy.exc import IntegrityError, ProgrammingError

from app import api
from app.database import Base, SessionLocal, engine
from app.models import hotel_today
from app.seed import CLEANERS, seed_rooms

APP_DIR = Path(__file__).parent
log = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    try:
        Base.metadata.create_all(engine)
        with SessionLocal() as db:
            seed_rooms(db)
    except (IntegrityError, ProgrammingError):
        # On Vercel two copies of the app can start at once; if the other one
        # created the tables or seeded the rooms first, its data is used.
        log.info("Database was set up by another instance")
    yield


app = FastAPI(title="Housekeeping board", lifespan=lifespan)
app.include_router(api.router)
app.mount("/static", StaticFiles(directory=APP_DIR / "static"), name="static")
templates = Jinja2Templates(directory=APP_DIR / "templates")

# Changes whenever app.css or app.js changes, so browsers fetch the new files
# after a deploy instead of reusing old copies.
STATIC_VERSION = hashlib.sha256(
    b"".join((APP_DIR / "static" / name).read_bytes() for name in ("app.css", "app.js"))
).hexdigest()[:10]


@app.get("/", response_class=HTMLResponse, include_in_schema=False)
def board(request: Request):
    return templates.TemplateResponse(
        request,
        "index.html",
        {"cleaners": CLEANERS, "today": hotel_today().isoformat(), "version": STATIC_VERSION},
    )
