# Notes

Draft of the short note for the submission. Edit it so it's in your own words.

## Decisions

- **One process, no build step.** FastAPI serves the page and the API, and
  a database holds the data. The page is server-rendered HTML with a little plain
  JavaScript. For ten rooms and one screen, a frontend framework would add
  more to explain than it saves.
- **SQLite locally, Postgres when live.** Vercel's free plan runs the app as
  short-lived functions that can't keep a file, so the live site uses a free
  Neon Postgres database. Only `app/database.py` knows the difference; the
  tests pass on both.
- **Phone first, the same page everywhere.** On a phone the board shows one
  status at a time behind tabs (tap or swipe), and a room opens as a sheet from
  the bottom that can be dragged down to close. From tablet width up, all three
  columns sit side by side and the room opens as a drawer on the right. On
  laptops and bigger screens the panel stays docked on the right instead: with
  no room open it shows today at a glance (counts, arrivals, rooms needing
  review, dirty rooms with no cleaner), and clicking a room swaps it in without
  covering the board, so staff can go from room to room. It's
  still one template and one script; the motion lives in a small `app.css`
  and is switched off when the device asks for reduced motion. Text fields are
  16px on phones so iOS doesn't zoom in when you type.
- **Rules live in one file.** `app/services.py` holds every state change, so the
  routes stay one line each and the rules are easy to find and test.
- **The board never trusts itself.** After every action the page reloads the
  room and the board from the API, so what staff see is what the server has.
  Text typed into the panel but not sent yet (a guest name, a request) is
  carried over the reload, so one action never wipes another half-done one.
- **Actions that don't fit are refused, not ignored.** Checking out an empty
  room, or marking a ready room cleaned, returns a 409 with a plain message. The
  panel only offers the next step for the room's status: Mark cleaned when
  dirty, Check out when occupied, and Check in (with the guest's name) when
  ready.
- **Staff can check guests in, but only into ready rooms.** Putting a guest in
  a dirty or occupied room from the board is refused. Checkin events from the
  booking feed still apply to any room, because the booking system is the
  source of truth. The name of a guest who is staying can be added or fixed,
  which covers checkin events that arrive without a name.
- **Staff set when the next guest is due.** An empty room (dirty or ready) can
  get an expected arrival date: today, tomorrow or any later day, never a past
  one. That date is what drives "Arriving today" and the room's place in its
  column. An occupied room's date is the day its guest arrived, so it can't be
  edited; it changes only by checking in or out.
- **"Today" is the hotel's day, not the server's.** Vercel runs on UTC, which
  in India would still say yesterday until 5:30 am. Dates use the hotel's time
  zone (`HOTEL_TIMEZONE`, default `Asia/Kolkata`), including the day a booking
  event's check-in counts as.
- **Completing a cleaning task only makes a *dirty* room ready.** A guest still
  in the room can ask for cleaning; finishing that must not show the room as
  free.
- **The LLM can only add tasks.** It never changes a room's status. Any failure
  (no key, timeout, API error, refusal, wrong JSON shape, an empty list, or the
  model saying it's unsure) becomes one task holding the guest's exact words
  with a "Needs review" badge. The reply is checked with a strict Pydantic
  model even though the API is also asked for structured JSON.
- **Gemini, on the free tier.** The provider sits behind one function,
  `ask_llm`, so switching from Claude to Gemini only touched that function and
  the config. Google's free tier may use requests to improve its models, which
  is fine for a demo but would need the paid tier for real guest data. When I
  tested it, `gemini-3.8-flash` and later `gemini-3.5-flash` were overloaded
  (errors 503 and 504), so the default is `gemini-3.5-flash-lite`, which sorts
  these short messages correctly in about a second. Overloads still end in
  "Needs review", never in a lost request.
- **"Skip cleaning today" becomes a request task**, not a cleaning task and not
  a hidden note, so staff see it on the board.
- **Out-of-order events:** the room follows the event that happened last by
  `occurred_at`. A late event that is older than one already processed is stored
  but not applied. That gives the same result as replaying every event in
  `occurred_at` order, without replaying anything.
- **Added `guest_name` to Event.** A checkin has to say who checked in. It's
  optional because the sample feed doesn't include it; the board then shows
  "Guest (no name given)".

## Trade-offs and what's unfinished

- Board actions (Check in and Check out on the panel) aren't stored as events, so an old
  event that arrives very late is only compared with other events, not with
  what staff did by hand.
- Duplicate events are found by checking for the `event_id` before inserting.
  If two copies arrive at exactly the same moment, the unique constraint on
  `event_id` rejects the second and it is answered as `duplicate: true`.
- When a guest checks out, their open request tasks stay open for staff to
  close.
- No login. Anyone with the link can change the board, which the brief asks for.
- The board checks for changes every 15 seconds while the page is on screen,
  and changed rooms glow briefly. That's polling, not live push, so another
  person's change can take up to 15 seconds to show. The open room panel isn't
  refreshed on that timer, so it never wipes a request someone is typing.
- The demo data's arrival dates are set relative to the day it was loaded, so
  they go out of date; staff can set new ones from the room panel. To start
  over, delete `housekeeping.db` locally, or empty the tables in the Neon
  console on the live site.
- A booked arrival whose day passes without a check-in just stops showing a
  badge. A real hotel would want a "no-show" flag instead.

## What I'd do next

- Push changes to open boards (server-sent events) instead of polling.
- Record board actions as events too, so all changes share one timeline.
- Let staff edit or split a "Needs review" task instead of only closing it.
- A short history per room (who cleaned it, when).

## How I used AI tools

<!-- Fill this in honestly: which tools you used, for what, and what you
     checked or changed yourself. -->
