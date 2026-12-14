import os
import tempfile
from collections.abc import Iterator

# Point the app at a throwaway database before it is imported.
# Set TEST_DATABASE_URL to run the same tests against Postgres.
os.environ["DATABASE_URL"] = os.environ.get(
    "TEST_DATABASE_URL", f"sqlite:///{tempfile.gettempdir()}/housekeeping-test.db"
)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import Base, engine  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture
def client() -> Iterator[TestClient]:
    # Fresh tables for every test; the app's startup re-seeds the ten rooms.
    Base.metadata.drop_all(engine)
    with TestClient(app) as test_client:
        yield test_client


def open_tasks(client: TestClient, room_number: str, kind: str | None = None) -> list[dict]:
    tasks = client.get(f"/api/rooms/{room_number}").json()["open_tasks"]
    return [task for task in tasks if kind is None or task["kind"] == kind]
