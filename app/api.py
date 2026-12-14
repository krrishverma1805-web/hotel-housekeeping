"""JSON API. The board page uses these endpoints for everything."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app import services
from app.database import get_db
from app.schemas import (
    ArrivalIn,
    AssignIn,
    EventIn,
    EventOut,
    GuestIn,
    GuestRequestIn,
    GuestRequestOut,
    RoomDetail,
    RoomOut,
    TaskOut,
)

router = APIRouter(prefix="/api")
DB = Annotated[Session, Depends(get_db)]


@router.get("/rooms", response_model=list[RoomOut])
def list_rooms(db: DB):
    return services.list_rooms(db)


@router.get("/rooms/{number}", response_model=RoomDetail)
def get_room(number: str, db: DB):
    return services.get_room(db, number)


@router.post("/rooms/{number}/assign", response_model=RoomDetail)
def assign_cleaner(number: str, body: AssignIn, db: DB):
    return services.assign_cleaner(db, number, body.cleaner_name)


@router.post("/rooms/{number}/clean", response_model=RoomDetail)
def mark_cleaned(number: str, db: DB):
    return services.mark_cleaned(db, number)


@router.post("/rooms/{number}/checkin", response_model=RoomDetail)
def check_in(number: str, body: GuestIn, db: DB):
    return services.check_in_guest(db, number, body.guest_name)


@router.post("/rooms/{number}/arrival", response_model=RoomDetail)
def set_expected_arrival(number: str, body: ArrivalIn, db: DB):
    return services.set_expected_arrival(db, number, body.arrival_date)


@router.post("/rooms/{number}/guest", response_model=RoomDetail)
def rename_guest(number: str, body: GuestIn, db: DB):
    return services.rename_guest(db, number, body.guest_name)


@router.post("/rooms/{number}/checkout", response_model=RoomDetail)
def check_out(number: str, db: DB):
    return services.check_out(db, number)


@router.get("/tasks", response_model=list[TaskOut])
def list_tasks(db: DB, status: Literal["open", "done"] | None = None):
    return services.list_tasks(db, status)


@router.post("/tasks/{task_id}/done", response_model=TaskOut)
def complete_task(task_id: int, db: DB):
    return services.complete_task(db, task_id)


@router.post("/guest-request", response_model=GuestRequestOut)
def guest_request(body: GuestRequestIn, db: DB):
    tasks, notes = services.create_guest_request(db, body.room_number, body.message)
    return GuestRequestOut(
        tasks=[TaskOut.model_validate(task) for task in tasks],
        notes=notes,
        needs_review=any(task.needs_review for task in tasks),
    )


@router.post("/events", response_model=EventOut)
def receive_event(body: EventIn, db: DB):
    room, duplicate, applied = services.record_event(db, body)
    return EventOut(duplicate=duplicate, applied=applied, room=RoomOut.model_validate(room))
