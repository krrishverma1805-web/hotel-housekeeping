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
