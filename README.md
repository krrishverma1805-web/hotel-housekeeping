# Housekeeping board

A small web app for hotel housekeeping staff: a board of rooms grouped into
**Occupied**, **Dirty** and **Ready**. It's built for phones first and lays out
for tablets and desktops too. Tap a room to assign a
cleaner, mark it cleaned, check a guest in or out, tick off tasks or add a guest
request. An LLM turns free-text guest requests into tasks.

One Python process (FastAPI) serves both the page and the JSON API. Data lives
in SQLite. The page is a Jinja template with Tailwind from a CDN and a little
plain JavaScript, so there is no build step.

## Run it

```bash
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
export GEMINI_API_KEY=...      # optional, free from aistudio.google.com
uvicorn app.main:app --reload
```

Open http://localhost:8000. The first run creates `housekeeping.db` and seeds
rooms 101 to 110. Delete that file to start over.

Without `GEMINI_API_KEY` everything still works, but every guest request
goes to staff review instead of being split into tasks.

## Test it

```bash
pytest
```

## How a room moves

```
occupied --(check out)--> dirty --(cleaning task done / mark cleaned)--> ready
   ^                                                                       |
   +---------------------------(checkin event)-----------------------------+
```

- **Check out** makes the room dirty, clears the guest and creates exactly one
  cleaning task. It only works on an occupied room (otherwise you get a 409).
- **Completing the cleaning task**, or **Mark cleaned**, makes the room ready.
- **Assign** stores the cleaner's name on the room.
- A **checkin event** makes the room occupied with that guest.
- Every change updates the room's `updated_at`.

## API

All JSON. Errors come back as `{"detail": ...}`: 404 for an unknown room or
task, 409 when an action doesn't fit the room's state, 422 for bad input.

| Method | Path | Body | Does |
|---|---|---|---|
| GET | `/api/rooms` | | All rooms, today's arrivals first |
| GET | `/api/rooms/{number}` | | One room with its open tasks |
| POST | `/api/rooms/{number}/assign` | `{"cleaner_name": "Ana"}` (`null` unassigns) | Set the cleaner |
| POST | `/api/rooms/{number}/clean` | | Dirty → ready, closes the cleaning task |
| POST | `/api/rooms/{number}/checkin` | `{"guest_name": "Sara Kim"}` | Ready → occupied with that guest |
| POST | `/api/rooms/{number}/guest` | `{"guest_name": "Sara Kim"}` | Add or fix the name of the guest staying |
| POST | `/api/rooms/{number}/arrival` | `{"arrival_date": "2026-12-16"}` or `null` | When the next guest is due (empty rooms only) |
| POST | `/api/rooms/{number}/checkout` | | Occupied → dirty, adds a cleaning task |
| GET | `/api/tasks?status=open` | | Tasks, newest first (`status` optional) |
| POST | `/api/tasks/{id}/done` | | Complete a task |
| POST | `/api/guest-request` | `{"room_number": "101", "message": "..."}` | LLM turns the message into tasks |
| POST | `/api/events` | `{"event_id", "type", "room_number", "occurred_at", "guest_name"?}` | Booking update (checkin / checkout) |

Interactive docs are at http://localhost:8000/docs.

## Guest requests and the LLM

`POST /api/guest-request` sends the room number and message to Gemini, using
the prompt in `GUEST_REQUEST_PROMPT` in `app/llm.py`. The reply must be JSON:

```json
{"tasks": [{"kind": "request", "note": "Extra towels"}], "notes": "", "needs_review": false}
```

One task is created per item. If the model says `needs_review`, returns no
tasks, times out, errors, is blocked or sends anything that doesn't match that
shape, exactly **one** request task is created with the guest's exact message
and a **Needs review** badge. Nothing is guessed and nothing is dropped.

The model is `gemini-3.5-flash-lite` by default; set `LLM_MODEL` to use another
one (on Vercel, in the project's environment variables, then redeploy).
Each call has a 15-second limit and one retry, so a busy model can't hang the
board.

"Extra towels, and please skip cleaning today" gives two request tasks
("Extra towels", "Skip cleaning today"). It never creates a cleaning task or
changes the room's status.

## Booking events (stretch goals)

`POST /api/events` accepts the sample feed as-is (`room` works as well as
`room_number`):

- **Duplicates:** an `event_id` we've already seen returns 200 with
  `"duplicate": true` and changes nothing.
- **Out of order:** the room always reflects the event that *happened* last
  (`occurred_at`), not the one that arrived last. A late event older than one
  we already have is stored with `"applied": false` and leaves the room alone.
  So a checkout that arrives after its checkin, but happened before it, leaves
  the room occupied.
- **Priority:** staff set the day the next guest is due on an empty room.
  Rooms with a guest arriving today come first in each column and get an
  "Arriving today" badge; later arrivals show the day ("Arriving tomorrow").
  "Today" is the hotel's date (`HOTEL_TIMEZONE`, default `Asia/Kolkata`), not
  the server's, which runs on UTC.

## Where things are

```
app/
  main.py          app setup, startup (create tables + seed), the board page
  api.py           the JSON routes, kept thin
  services.py      the housekeeping rules: checkout, clean, tasks, events
  llm.py           GUEST_REQUEST_PROMPT and the Gemini call
  models.py        Room, Task, Event tables
  schemas.py       request/response shapes and validation
  seed.py          the ten starting rooms and the cleaner list
  database.py      SQLite engine and session
  templates/index.html   page layout
  static/app.js          board, room panel, actions and auto-refresh
  static/app.css         animations and the panel's slide-in
tests/             pytest, one file per area
```

Common changes:

- **Change a rule** (e.g. checkout also unassigns the cleaner): `app/services.py`.
- **Change the cleaners or starting rooms:** `app/seed.py`.
- **Change how guest messages are read:** `GUEST_REQUEST_PROMPT` in `app/llm.py`.
- **Add a field to rooms:** `models.py` (column), `schemas.py` (`RoomOut`), then
  show it in `roomCard` / `renderPanel` in `app/static/app.js`. Delete
  `housekeeping.db` so the table is recreated.
- **Change the look:** Tailwind classes in `index.html` and `app.js`; motion is
  in `app.css`.

## Deploy

The live board runs on Vercel's free plan, which runs `app/main.py` as a
function. Functions can't keep a file between requests, so the live site uses
a free Neon Postgres database instead of SQLite: Vercel sets `DATABASE_URL`
when the database is added from the project's **Storage** tab, and
`app/database.py` switches to Postgres when it sees it. `GEMINI_API_KEY` is set
in the project's environment variables, never in the code.

The tests run against Postgres as well as SQLite:

```bash
TEST_DATABASE_URL=postgresql://user:password@localhost:5432/housekeeping pytest
```

The live database keeps its data between visits. Wipe its tables from the Neon
console to go back to the seed data.
