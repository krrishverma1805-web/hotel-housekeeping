"""Housekeeping rules. The API routes are thin wrappers around these functions."""

from datetime import date

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app import llm
from app.models import Event, Room, Task, hotel_date, hotel_today, utcnow
from app.schemas import EventIn


def get_room(db: Session, number: str) -> Room:
    room = db.scalar(select(Room).where(Room.number == number))
    if room is None:
        raise HTTPException(status_code=404, detail=f"Room {number} not found")
    return room


def list_rooms(db: Session) -> list[Room]:
    rooms = db.scalars(select(Room).options(selectinload(Room.tasks))).all()
    # Rooms with a guest arriving today come first, then by room number.
    return sorted(rooms, key=lambda room: (not room.arriving_today, room.number))


def get_task(db: Session, task_id: int) -> Task:
    task = db.get(Task, task_id)
    if task is None:
        raise HTTPException(status_code=404, detail=f"Task {task_id} not found")
    return task


def list_tasks(db: Session, status: str | None) -> list[Task]:
    query = select(Task).order_by(Task.created_at.desc())
    if status:
        query = query.where(Task.status == status)
    return list(db.scalars(query))


def assign_cleaner(db: Session, number: str, cleaner_name: str | None) -> Room:
    room = get_room(db, number)
    room.cleaner_name = cleaner_name
    touch(room)
    db.commit()
    return room


def check_in_guest(db: Session, number: str, guest_name: str) -> Room:
    room = get_room(db, number)
    # Only a clean, empty room takes a new guest. The booking feed can still
    # check anyone in, because the hotel's booking system has the last word.
    if room.status != "ready":
        raise HTTPException(
            status_code=409, detail=f"Room {number} is {room.status}; only ready rooms can take a new guest"
        )
    check_in(room, guest_name, hotel_today())
    db.commit()
    return room


def set_expected_arrival(db: Session, number: str, arrival_date: date | None) -> Room:
    """Note when the next guest is due, so staff know which rooms to get ready first."""
    room = get_room(db, number)
    # For an occupied room the date is when its guest arrived; it only changes by checking in or out.
    if room.status == "occupied":
        raise HTTPException(
            status_code=409, detail=f"Room {number} has a guest in it; check them out before booking the next one"
        )
    if arrival_date is not None and arrival_date < hotel_today():
        raise HTTPException(status_code=422, detail="The arrival date can't be in the past")
    room.arrival_date = arrival_date
    touch(room)
    db.commit()
    return room


def rename_guest(db: Session, number: str, guest_name: str) -> Room:
    """Fix or add the name of the guest who is staying, e.g. after a checkin event without one."""
    room = get_room(db, number)
    if room.status != "occupied":
        raise HTTPException(status_code=409, detail=f"Room {number} is {room.status}, so there is no guest to name")
    room.guest_name = guest_name
    touch(room)
    db.commit()
    return room


def check_out(db: Session, number: str) -> Room:
    room = get_room(db, number)
    if room.status != "occupied":
        raise HTTPException(
            status_code=409, detail=f"Room {number} is {room.status}, so there is no guest to check out"
        )
    vacate(room)
    db.commit()
    return room


def mark_cleaned(db: Session, number: str) -> Room:
    room = get_room(db, number)
    if room.status != "dirty":
        raise HTTPException(
            status_code=409, detail=f"Room {number} is {room.status}; only dirty rooms can be marked cleaned"
        )
    for task in room.open_tasks:
        if task.kind == "cleaning":
            finish(task)
    room.status = "ready"
    touch(room)
    db.commit()
    return room


def complete_task(db: Session, task_id: int) -> Task:
    task = get_task(db, task_id)
    if task.status == "done":
        raise HTTPException(status_code=409, detail=f"Task {task_id} is already done")
    finish(task)
    room = task.room
    # Only a vacant dirty room becomes ready. A cleaning request from a guest
    # who is still in the room must not make it look free.
    if task.kind == "cleaning" and room.status == "dirty":
        room.status = "ready"
    touch(room)
    db.commit()
    return task


def create_guest_request(db: Session, number: str, message: str) -> tuple[list[Task], str]:
    room = get_room(db, number)
    result = llm.interpret_guest_message(room.number, message)
    if result.needs_review or not result.tasks:
        # Keep the guest's exact words so staff can decide; nothing is guessed or lost.
        tasks = [Task(kind="request", note=message, source="guest_request", needs_review=True)]
    else:
        tasks = [Task(kind=item.kind, note=item.note, source="guest_request") for item in result.tasks]
    room.tasks.extend(tasks)
    touch(room)
    db.commit()
    return tasks, result.notes


def record_event(db: Session, event: EventIn) -> tuple[Room, bool, bool]:
    """Store a booking event. Returns (room, duplicate, applied).

    Events can arrive twice or out of order. The room always reflects the
    event that happened last (by occurred_at), so a late event that is older
    than one we already have is stored but does not change the room.
    """
    existing = db.scalar(select(Event).where(Event.event_id == event.event_id))
    if existing is not None:
        return get_room(db, existing.room_number), True, False

    room = get_room(db, event.room_number)
    latest = db.scalar(select(func.max(Event.occurred_at)).where(Event.room_number == room.number))
    db.add(Event(**event.model_dump()))
    applied = latest is None or event.occurred_at > latest
    if applied and event.type == "checkout":
        vacate(room)
    elif applied:
        check_in(room, event.guest_name, hotel_date(event.occurred_at))
    try:
        db.commit()
    except IntegrityError:
        # The same event arrived twice at the same moment and the other copy was saved first.
        db.rollback()
        return get_room(db, event.room_number), True, False
    return room, False, applied


def vacate(room: Room) -> None:
    """The guest has left. Never creates a second open cleaning task."""
    room.status = "dirty"
    room.guest_name = None
    room.arrival_date = None
    if not any(task.kind == "cleaning" for task in room.open_tasks):
        room.tasks.append(Task(kind="cleaning", note="Clean after checkout", source="system"))
    touch(room)


def check_in(room: Room, guest_name: str | None, arrival_date: date) -> None:
    room.status = "occupied"
    room.guest_name = guest_name
    room.arrival_date = arrival_date
    touch(room)


def finish(task: Task) -> None:
    task.status = "done"
    task.done_at = utcnow()


def touch(room: Room) -> None:
    room.updated_at = utcnow()
