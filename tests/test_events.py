from tests.conftest import open_tasks


def test_duplicate_event_creates_no_second_task(client):
    event = {"event_id": "e1", "type": "checkout", "room": "101", "occurred_at": "2027-01-10T10:00:00Z"}

    first = client.post("/api/events", json=event)
    second = client.post("/api/events", json=event)

    assert first.json()["duplicate"] is False
    assert second.status_code == 200
    assert second.json()["duplicate"] is True
    assert second.json()["room"]["status"] == "dirty"
    assert len(open_tasks(client, "101", "cleaning")) == 1


def test_checkout_arriving_before_its_checkin_leaves_room_occupied(client):
    checkin = {"event_id": "e2", "type": "checkin", "room": "102", "occurred_at": "2027-01-10T14:00:00Z"}
    late_checkout = {"event_id": "e3", "type": "checkout", "room": "102", "occurred_at": "2027-01-10T09:00:00Z"}

    client.post("/api/events", json=checkin)
    response = client.post("/api/events", json=late_checkout)

    assert response.json()["applied"] is False
    assert client.get("/api/rooms/102").json()["status"] == "occupied"
    assert open_tasks(client, "102", "cleaning") == []
