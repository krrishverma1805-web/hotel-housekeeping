"""The three tables: rooms, their tasks, and booking events."""

from datetime import UTC, date, datetime

from sqlalchemy import ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def utcnow() -> datetime:
    # SQLite has no timezones, so every timestamp is stored as naive UTC.
    return datetime.now(UTC).replace(tzinfo=None)


class Room(Base):
    __tablename__ = "rooms"

    id: Mapped[int] = mapped_column(primary_key=True)
    number: Mapped[str] = mapped_column(String(10), unique=True)
    status: Mapped[str] = mapped_column(String(10))  # occupied | dirty | ready
    guest_name: Mapped[str | None] = mapped_column(String(100))
    arrival_date: Mapped[date | None]
    cleaner_name: Mapped[str | None] = mapped_column(String(50))
    updated_at: Mapped[datetime] = mapped_column(default=utcnow)

    tasks: Mapped[list["Task"]] = relationship(back_populates="room", order_by="Task.id")

    @property
    def open_tasks(self) -> list["Task"]:
        return [task for task in self.tasks if task.status == "open"]

    @property
    def open_task_count(self) -> int:
        return len(self.open_tasks)

    @property
    def needs_review(self) -> bool:
        return any(task.needs_review for task in self.open_tasks)

    @property
    def arriving_today(self) -> bool:
        return self.arrival_date == date.today()


class Task(Base):
    __tablename__ = "tasks"

    id: Mapped[int] = mapped_column(primary_key=True)
    room_id: Mapped[int] = mapped_column(ForeignKey("rooms.id"))
    kind: Mapped[str] = mapped_column(String(10))  # cleaning | request
    note: Mapped[str] = mapped_column(String(500))
    status: Mapped[str] = mapped_column(String(10), default="open")  # open | done
    source: Mapped[str] = mapped_column(String(20))  # system | guest_request
    needs_review: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(default=utcnow)
    done_at: Mapped[datetime | None]

    room: Mapped[Room] = relationship(back_populates="tasks")

    @property
    def room_number(self) -> str:
        return self.room.number


class Event(Base):
    __tablename__ = "events"

    id: Mapped[int] = mapped_column(primary_key=True)
    event_id: Mapped[str] = mapped_column(String(100), unique=True)
    type: Mapped[str] = mapped_column(String(10))  # checkin | checkout
    room_number: Mapped[str] = mapped_column(String(10))
    guest_name: Mapped[str | None] = mapped_column(String(100))
    occurred_at: Mapped[datetime]
    received_at: Mapped[datetime] = mapped_column(default=utcnow)
