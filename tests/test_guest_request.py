import json

import pytest

from app import llm
from tests.conftest import open_tasks


def fake_llm(monkeypatch: pytest.MonkeyPatch, reply: str) -> None:
    monkeypatch.setattr(llm, "ask_llm", lambda room_number, message: reply)


def test_ambiguous_request_creates_one_review_task_with_the_raw_message(client, monkeypatch):
    message = "can someone sort out the thing from yesterday"
    fake_llm(monkeypatch, json.dumps({"tasks": [], "notes": "Unclear what 'the thing' is.", "needs_review": True}))

    response = client.post("/api/guest-request", json={"room_number": "104", "message": message})

    assert response.status_code == 200
    assert response.json()["needs_review"] is True
    [task] = open_tasks(client, "104")
    assert task["note"] == message
    assert task["kind"] == "request"
    assert task["needs_review"] is True
    # The board card flags the room too, so staff see it without opening every room.
    assert client.get("/api/rooms/104").json()["needs_review"] is True


def test_invalid_json_from_the_model_goes_to_review(client, monkeypatch):
    fake_llm(monkeypatch, "Sure! Here are the tasks: towels")

    client.post("/api/guest-request", json={"room_number": "104", "message": "Extra towels please"})

    [task] = open_tasks(client, "104")
    assert task["note"] == "Extra towels please"
    assert task["needs_review"] is True


def test_towels_and_skip_cleaning_makes_no_cleaning_task(client, monkeypatch):
    reply = {
        "tasks": [
            {"kind": "request", "note": "Extra towels"},
            {"kind": "request", "note": "Skip cleaning today"},
        ],
        "notes": "",
        "needs_review": False,
    }
    fake_llm(monkeypatch, json.dumps(reply))

    response = client.post(
        "/api/guest-request",
        json={"room_number": "104", "message": "Can I have extra towels, and please skip cleaning today."},
    )

    assert response.json()["needs_review"] is False
    assert [task["note"] for task in open_tasks(client, "104")] == ["Extra towels", "Skip cleaning today"]
    assert open_tasks(client, "104", "cleaning") == []
    assert client.get("/api/rooms/104").json()["status"] == "occupied"
