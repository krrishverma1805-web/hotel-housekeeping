"""Made-up starting data so the board is not empty on first run."""

from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Room, Task, hotel_today

CLEANERS = ["Ana", "Bilal", "Chen", "Dina"]

# number, status, guest, arrival (days from today), cleaner
ROOMS = [
    ("101", "occupied", "Maya Patel", -2, None),
    ("102", "ready", None, None, None),
    ("103", "dirty", None, 0, "Ana"),
    ("104", "occupied", "Tom Becker", 0, None),
    ("105", "dirty", None, 1, "Bilal"),
    ("106", "ready", None, None, "Chen"),
    ("107", "occupied", "Lena Fischer", -1, None),
    ("108", "dirty", None, None, None),
    ("109", "ready", None, 0, "Dina"),
    ("110", "occupied", "Omar Haddad", -3, None),
]


def seed_rooms(db: Session) -> None:
    if db.scalar(select(Room.id).limit(1)) is not None:
        return
    today = hotel_today()
    for number, status, guest, arrival_offset, cleaner in ROOMS:
        room = Room(
            number=number,
            status=status,
            guest_name=guest,
            arrival_date=today + timedelta(days=arrival_offset) if arrival_offset is not None else None,
            cleaner_name=cleaner,
        )
        if status == "dirty":
            room.tasks.append(Task(kind="cleaning", note="Clean after checkout", source="system"))
        db.add(room)
    db.commit()
