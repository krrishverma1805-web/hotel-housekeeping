from datetime import timedelta

from app.models import hotel_today
from tests.conftest import open_tasks


def test_checkout_makes_room_dirty_with_exactly_one_cleaning_task(client):
    response = client.post("/api/rooms/101/checkout")

    assert response.status_code == 200
    room = response.json()
    assert room["status"] == "dirty"
    assert room["guest_name"] is None
    assert len(open_tasks(client, "101", "cleaning")) == 1


def test_completing_the_cleaning_task_makes_room_ready(client):
    client.post("/api/rooms/101/checkout")
    [task] = open_tasks(client, "101", "cleaning")

    response = client.post(f"/api/tasks/{task['id']}/done")

    assert response.status_code == 200
    assert response.json()["status"] == "done"
    assert client.get("/api/rooms/101").json()["status"] == "ready"


def test_checkout_twice_is_rejected_and_keeps_one_task(client):
    client.post("/api/rooms/101/checkout")

    response = client.post("/api/rooms/101/checkout")

    assert response.status_code == 409
    assert len(open_tasks(client, "101", "cleaning")) == 1


def test_checkin_puts_the_guest_in_a_ready_room(client):
    response = client.post("/api/rooms/102/checkin", json={"guest_name": "  Sara Kim "})

    assert response.status_code == 200
    room = response.json()
    assert room["status"] == "occupied"
    assert room["guest_name"] == "Sara Kim"
    assert room["arriving_today"] is True


def test_checkin_is_refused_unless_the_room_is_ready(client):
    occupied = client.post("/api/rooms/101/checkin", json={"guest_name": "Sara Kim"})
    dirty = client.post("/api/rooms/103/checkin", json={"guest_name": "Sara Kim"})
    blank = client.post("/api/rooms/102/checkin", json={"guest_name": "   "})

    assert occupied.status_code == 409
    assert dirty.status_code == 409
    assert blank.status_code == 422
    assert client.get("/api/rooms/101").json()["guest_name"] == "Maya Patel"
    assert client.get("/api/rooms/102").json()["status"] == "ready"


def test_guest_name_can_be_added_after_a_checkin_event_without_one(client):
    event = {"event_id": "e9", "type": "checkin", "room": "106", "occurred_at": "2027-01-10T14:00:00Z"}
    client.post("/api/events", json=event)

    response = client.post("/api/rooms/106/guest", json={"guest_name": "Sara Kim"})

    assert response.status_code == 200
    assert response.json()["guest_name"] == "Sara Kim"
    assert client.post("/api/rooms/102/guest", json={"guest_name": "Sara Kim"}).status_code == 409


def test_staff_can_set_and_clear_the_next_arrival(client):
    tomorrow = (hotel_today() + timedelta(days=1)).isoformat()

    response = client.post("/api/rooms/102/arrival", json={"arrival_date": tomorrow})

    assert response.status_code == 200
    room = response.json()
    assert room["arrival_date"] == tomorrow
    assert room["days_until_arrival"] == 1
    assert room["arriving_today"] is False

    today = client.post("/api/rooms/108/arrival", json={"arrival_date": hotel_today().isoformat()}).json()
    assert today["arriving_today"] is True

    cleared = client.post("/api/rooms/102/arrival", json={"arrival_date": None}).json()
    assert cleared["arrival_date"] is None


def test_next_arrival_is_refused_for_past_dates_and_occupied_rooms(client):
    yesterday = (hotel_today() - timedelta(days=1)).isoformat()
    tomorrow = (hotel_today() + timedelta(days=1)).isoformat()

    past = client.post("/api/rooms/102/arrival", json={"arrival_date": yesterday})
    occupied = client.post("/api/rooms/101/arrival", json={"arrival_date": tomorrow})

    assert past.status_code == 422
    assert occupied.status_code == 409
    assert client.get("/api/rooms/102").json()["arrival_date"] is None


def test_checkin_event_uses_the_hotels_calendar_day(client):
    # 20:00 UTC on 10 January is already 11 January in India.
    event = {"event_id": "e10", "type": "checkin", "room": "102", "occurred_at": "2027-01-10T20:00:00Z"}

    room = client.post("/api/events", json=event).json()["room"]

    assert room["arrival_date"] == "2027-01-11"


def test_board_page_has_all_three_columns(client):
    page = client.get("/")

    assert page.status_code == 200
    for status in ("occupied", "dirty", "ready"):
        assert f'data-column="{status}"' in page.text
    assert client.get("/static/app.css").status_code == 200


def test_unknown_room_returns_404(client):
    response = client.post("/api/rooms/999/checkout")

    assert response.status_code == 404
    assert response.json()["detail"] == "Room 999 not found"
