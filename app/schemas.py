"""Request and response shapes for the JSON API."""

from datetime import UTC, date, datetime
from typing import Literal

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, field_validator


class TaskOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    room_number: str
    kind: str
    note: str
    status: str
    source: str
    needs_review: bool
    created_at: datetime
    done_at: datetime | None


class RoomOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    number: str
    status: str
    guest_name: str | None
    arrival_date: date | None
    arriving_today: bool
    days_until_arrival: int | None
    cleaner_name: str | None
    open_task_count: int
    needs_review: bool
    updated_at: datetime


class RoomDetail(RoomOut):
    open_tasks: list[TaskOut]


class Input(BaseModel):
    # Trim whitespace everywhere, and accept room numbers sent as numbers (101 as well as "101").
    model_config = ConfigDict(str_strip_whitespace=True, coerce_numbers_to_str=True)


class AssignIn(Input):
    cleaner_name: str | None = Field(min_length=1, max_length=50)  # null unassigns


class GuestIn(Input):
    guest_name: str = Field(min_length=1, max_length=100)


class ArrivalIn(Input):
    arrival_date: date | None  # null clears it


class GuestRequestIn(Input):
    room_number: str
    message: str = Field(min_length=1, max_length=500)


class GuestRequestOut(BaseModel):
    tasks: list[TaskOut]
    notes: str
    needs_review: bool


class EventIn(Input):
    event_id: str = Field(min_length=1, max_length=100)
    type: Literal["checkin", "checkout"]
    # The sample booking feed calls this field "room", so accept both names.
    room_number: str = Field(validation_alias=AliasChoices("room_number", "room"))
    occurred_at: datetime
    guest_name: str | None = Field(default=None, max_length=100)

    @field_validator("occurred_at")
    @classmethod
    def to_naive_utc(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            return value  # no offset given, so assume it is already UTC
        return value.astimezone(UTC).replace(tzinfo=None)


class EventOut(BaseModel):
    duplicate: bool
    applied: bool  # false when a newer event for the room was already processed
    room: RoomOut
