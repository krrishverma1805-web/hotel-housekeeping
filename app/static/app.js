// Board page. Every change goes through the JSON API, then the board and
// the open panel are reloaded from the server so they never drift apart.

const app = document.getElementById("app");
const board = document.getElementById("board");
const boardError = document.getElementById("board-error");
const tabs = document.getElementById("tabs");
const search = document.getElementById("search");
const refreshButton = document.getElementById("refresh");
const updated = document.getElementById("updated");
const panel = document.getElementById("panel");
const sheet = panel.querySelector(".sheet");
const panelBody = document.getElementById("panel-body");
const toast = document.getElementById("toast");

const STATUSES = ["occupied", "dirty", "ready"];
const STATUS = {
  occupied: {
    label: "Occupied",
    dot: "bg-sky-500",
    pill: "bg-sky-50 text-sky-700",
    hint: "A guest is staying. Check out when they leave.",
    empty: "No guests in right now",
  },
  dirty: {
    label: "Dirty",
    dot: "bg-amber-500",
    pill: "bg-amber-50 text-amber-800",
    hint: "Needs cleaning. Mark it cleaned when it's done.",
    empty: "Nothing to clean",
  },
  ready: {
    label: "Ready",
    dot: "bg-emerald-500",
    pill: "bg-emerald-50 text-emerald-700",
    hint: "Clean and empty. Type the guest's name to check them in.",
    empty: "No rooms ready yet",
  },
};
const QUICK_REQUESTS = ["Extra towels", "More pillows", "Skip cleaning today"];
const AUTO_REFRESH_MS = 15000;

const ICON_PATHS = {
  check: '<path d="M5 13l4 4L19 7"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4m0 4h.01"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>',
  cleaned: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.5 2.5L16 9.5"/>',
  door: '<path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9"/>',
  checkin: '<path d="M14 4h5v16h-5M4 12h10m-4-4l4 4-4 4"/>',
};

let rooms = []; // the last list the server sent
let lastSeen = null; // room number -> its JSON at the last render, to spot changes
let activeTab = "dirty"; // the column phones show; housekeeping starts with dirty rooms
let openRoomNumber = null;
let loadCount = 0;

// ---- Helpers ----

async function api(path, { method = "GET", body } = {}) {
  const response = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => {
    throw new Error("can't reach the server. Check your connection and try again.");
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(errorText(data) || `Request failed (${response.status})`);
  return data;
}

function errorText(data) {
  const detail = data?.detail;
  if (Array.isArray(detail)) return detail.map((item) => item.msg).join(", ");
  return detail;
}

function esc(value) {
  const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(value ?? "").replace(/[&<>"']/g, (char) => entities[char]);
}

function icon(name, size = "h-5 w-5") {
  return `<svg class="${size} shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
               stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name]}</svg>`;
}

const SPINNER = `<svg class="h-5 w-5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
  <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="3" opacity="0.25"/>
  <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>`;

function guestLabel(room) {
  if (room.guest_name) return room.guest_name;
  return room.status === "occupied" ? "Guest (no name given)" : "No guest";
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function badge(text, colors) {
  return `<span class="whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${colors}">${esc(text)}</span>`;
}

// When the next guest is due. Once they are in, today's arrival has happened.
// The server says how many days away the date is, using the hotel's calendar.
function arrivalBadge(room) {
  const days = room.days_until_arrival;
  if (room.status === "occupied") return days === 0 ? badge("Arrived today", "bg-violet-100 text-violet-800") : "";
  if (days === 0) return badge("Arriving today", "bg-violet-100 text-violet-800");
  if (days > 0) return badge(`Arriving ${arrivalWhen(room)}`, "bg-violet-50 text-violet-700 ring-1 ring-inset ring-violet-200");
  return ""; // no date, or the date has passed without a check-in
}

function arrivalWhen(room) {
  if (room.days_until_arrival === 0) return "today";
  if (room.days_until_arrival === 1) return "tomorrow";
  return shortDate(room.arrival_date);
}

function shortDate(isoDate) {
  return new Date(`${isoDate}T12:00:00`).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
}

// "2026-12-14" plus 1 day is "2026-12-15", whatever the browser's time zone.
function addDays(isoDate, days) {
  const day = new Date(`${isoDate}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Restart a CSS animation on an element that is already on the page.
function replay(element, className) {
  element.classList.remove(className);
  void element.offsetWidth;
  element.classList.add(className);
}

function isPhone() {
  return !window.matchMedia("(min-width: 768px)").matches;
}

// From laptop width up, the room panel is a fixed column on the right instead
// of a sheet over the board (see app.css), so the board stays usable beside it.
const wideScreen = window.matchMedia("(min-width: 1280px)");
function isDocked() {
  return wideScreen.matches;
}

function showToast(message, kind = "error") {
  const text = message.charAt(0).toUpperCase() + message.slice(1);
  const color = kind === "error" ? "text-red-300" : "text-emerald-300";
  toast.innerHTML = `<span class="${color}">${icon(kind === "error" ? "alert" : "check")}</span><span>${esc(text)}</span>`;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), kind === "error" ? 5000 : 2500);
}

// ---- Board ----

async function loadBoard({ quiet = false } = {}) {
  const thisLoad = ++loadCount;
  try {
    const latest = await api("/api/rooms");
    if (thisLoad !== loadCount) return; // a newer load has started; let that one win
    const changed = JSON.stringify(latest) !== JSON.stringify(rooms);
    rooms = latest;
    if (changed || !lastSeen) renderBoard();
    boardError.hidden = true;
    board.hidden = false;
    updated.textContent = `${todayLabel()} · Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  } catch (error) {
    if (thisLoad !== loadCount) return;
    if (!lastSeen) return showBoardError(error.message);
    if (quiet) updated.textContent = `${todayLabel()} · Can't reach the server, retrying…`;
    else showToast(`Couldn't refresh the board: ${error.message}`);
  }
}

function todayLabel() {
  return new Date().toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}

function showBoardError(message) {
  board.hidden = true;
  boardError.hidden = false;
  boardError.innerHTML = `
    <p>Couldn't load rooms: ${esc(message)}</p>
    <button data-retry class="mt-4 rounded-xl bg-stone-900 px-5 py-2.5 font-medium text-white transition active:scale-95">Try again</button>`;
}

function matchesSearch(room, query) {
  if (!query) return true;
  return [room.number, room.guest_name, room.cleaner_name].some((value) => value?.toLowerCase().includes(query));
}

function renderBoard() {
  const query = search.value.trim().toLowerCase();
  const shown = rooms.filter((room) => matchesSearch(room, query));
  const firstRender = !lastSeen;
  const seen = new Map(rooms.map((room) => [room.number, JSON.stringify(room)]));

  for (const status of STATUSES) {
    const inColumn = shown.filter((room) => room.status === status);
    setCount(status, inColumn.length, !firstRender);
    board.querySelector(`[data-column="${status}"]`).innerHTML = inColumn.length
      ? inColumn
          .map((room, index) => {
            const changed = !firstRender && lastSeen.get(room.number) !== seen.get(room.number);
            return roomCard(room, index, firstRender ? "rise" : changed ? "flash" : "");
          })
          .join("")
      : emptyColumn(query ? "No matches" : STATUS[status].empty);
  }
  lastSeen = seen;
  if (isDocked() && !openRoomNumber) renderOverview();

  // While searching on a phone, jump to a tab that has matches.
  const counts = STATUSES.map((status) => shown.filter((room) => room.status === status).length);
  if (query && !counts[STATUSES.indexOf(activeTab)] && counts.some(Boolean)) {
    showTab(STATUSES[counts.findIndex(Boolean)]);
  }
}

function setCount(status, count, animate) {
  for (const element of document.querySelectorAll(`[data-count="${status}"]`)) {
    if (animate && element.textContent !== String(count)) replay(element, "bump");
    element.textContent = count;
  }
}

function emptyColumn(text) {
  return `<li class="rise rounded-2xl border-2 border-dashed border-stone-300/80 p-6 text-center text-sm text-stone-400 sm:col-span-2 md:col-span-1">${esc(text)}</li>`;
}

function roomCard(room, index, motion) {
  const badges = [
    room.needs_review && badge("Needs review", "bg-amber-100 text-amber-800"),
    arrivalBadge(room),
  ].filter(Boolean);
  const tasks = room.open_task_count
    ? `<span class="rounded-full bg-stone-900 px-2 py-0.5 font-medium text-white">${plural(room.open_task_count, "task")}</span>`
    : `<span class="text-stone-400">No tasks</span>`;
  return `
    <li class="${motion}" style="--i: ${index}">
      <button data-room="${esc(room.number)}" aria-label="Room ${esc(room.number)}, ${STATUS[room.status].label}"
              aria-current="${room.number === openRoomNumber}"
              class="card w-full rounded-2xl bg-white p-4 text-left shadow-sm ring-1 ring-stone-200/80 hover:shadow-md
                     focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stone-900">
        <div class="flex items-start justify-between gap-2">
          <span class="flex items-center gap-2 text-lg font-semibold tabular-nums text-stone-900">
            <span class="h-2.5 w-2.5 rounded-full ${STATUS[room.status].dot}"></span>${esc(room.number)}
          </span>
          <span class="flex flex-wrap justify-end gap-1">${badges.join("")}</span>
        </div>
        <p class="mt-1 truncate text-sm ${room.guest_name ? "font-medium text-stone-700" : "text-stone-400"}">${esc(guestLabel(room))}</p>
        <div class="mt-3 flex items-center justify-between gap-2 text-xs text-stone-500">
          ${cleanerTag(room.cleaner_name)}${tasks}
        </div>
      </button>
    </li>`;
}

function cleanerTag(name) {
  if (!name) {
    return `<span class="flex items-center gap-1.5 text-stone-400">
      <span class="h-6 w-6 rounded-full border-2 border-dashed border-stone-300"></span>No cleaner</span>`;
  }
  return `<span class="flex min-w-0 items-center gap-1.5 font-medium text-stone-700">
    <span class="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-stone-800 text-[11px] text-white">${esc(name.charAt(0))}</span>
    <span class="truncate">${esc(name)}</span></span>`;
}

// Phones show one column at a time; on wider screens md:block shows all three.
function showTab(status) {
  activeTab = status;
  for (const section of board.querySelectorAll("[data-section]")) {
    section.classList.toggle("hidden", section.dataset.section !== status);
  }
  for (const tab of tabs.querySelectorAll("[data-tab]")) {
    tab.setAttribute("aria-pressed", tab.dataset.tab === status);
  }
}

function switchTab(status) {
  if (status === activeTab) return;
  showTab(status);
  replay(board.querySelector(`[data-section="${status}"]`), "rise");
}

// ---- Room panel ----

async function openRoom(number) {
  openRoomNumber = number;
  panelBody.innerHTML = `
    <h2 class="text-2xl font-semibold tracking-tight">Room ${esc(number)}</h2>
    <div class="mt-5 animate-pulse space-y-3">
      <div class="h-12 rounded-xl bg-stone-100"></div>
      <div class="h-10 rounded-xl bg-stone-100"></div>
      <div class="h-28 rounded-xl bg-stone-100"></div>
    </div>`;
  markSelected();
  if (isDocked()) {
    replay(panelBody, "rise");
  } else {
    panel.hidden = false;
    app.inert = true;
    document.body.classList.add("overflow-hidden");
    void panel.offsetWidth; // draw the closed position first so the slide-in animates
    panel.classList.add("open");
    sheet.focus({ preventScroll: true });
  }
  await refreshPanel();
}

function markSelected() {
  for (const card of board.querySelectorAll("[data-room]")) {
    card.setAttribute("aria-current", card.dataset.room === openRoomNumber);
  }
}

// Re-draw the open room from the server. Anything typed but not sent yet is
// put back, so picking a cleaner never wipes a half-typed guest name. `sent`
// names the form that was just submitted; only that one starts empty again.
async function refreshPanel({ sent } = {}) {
  if (!openRoomNumber) return;
  try {
    const room = await api(`/api/rooms/${encodeURIComponent(openRoomNumber)}`);
    const drafts = unsentText(sent);
    renderPanel(room);
    restoreText(drafts);
  } catch (error) {
    panelBody.innerHTML = `
      <div class="flex justify-end">${closeButton()}</div>
      <p class="py-8 text-center text-sm text-red-700">Couldn't load this room: ${esc(error.message)}</p>`;
  }
}

function unsentText(sentForm) {
  return [...panelBody.querySelectorAll("form[data-action] input, form[data-action] textarea")]
    .filter((field) => field.value !== field.defaultValue && field.form.dataset.action !== sentForm)
    .map((field) => ({ form: field.form.dataset.action, name: field.name, value: field.value }));
}

function restoreText(drafts) {
  for (const { form, name, value } of drafts) {
    const field = panelBody.querySelector(`form[data-action="${form}"] [name="${name}"]`);
    if (field) field.value = value; // gone if the room changed, e.g. the check-in box once a guest is in
  }
}

function closePanel() {
  if (!openRoomNumber) return;
  const number = openRoomNumber;
  openRoomNumber = null;
  markSelected();
  if (isDocked()) {
    renderOverview();
    replay(panelBody, "rise");
    return;
  }
  panel.classList.remove("open");
  app.inert = false;
  document.body.classList.remove("overflow-hidden");
  setTimeout(() => {
    if (!openRoomNumber) panel.hidden = true; // unless another room opened meanwhile
  }, 400);
  board.querySelector(`[data-room="${CSS.escape(number)}"]`)?.focus({ preventScroll: true });
}

// What the docked panel shows when no room is open: today at a glance, with
// the rooms that need someone's attention one click away.
function renderOverview() {
  if (!lastSeen) {
    panelBody.innerHTML = `<div class="animate-pulse space-y-3"><div class="h-8 w-32 rounded-lg bg-stone-100"></div>
      <div class="grid grid-cols-2 gap-3">${'<div class="h-20 rounded-2xl bg-stone-100"></div>'.repeat(4)}</div></div>`;
    return;
  }
  const count = (test) => rooms.filter(test).length;
  const stat = (label, value, dot) => `
    <div class="rounded-2xl bg-stone-50 p-4 ring-1 ring-stone-200/70">
      <p class="flex items-center gap-2 text-xs font-medium text-stone-500"><span class="h-2 w-2 rounded-full ${dot}"></span>${label}</p>
      <p class="mt-1 text-2xl font-semibold tabular-nums text-stone-900">${value}</p>
    </div>`;
  const list = (title, picked, empty, note = (room) => STATUS[room.status].label) => `
    ${sectionTitle(`${title}${picked.length ? ` · ${picked.length}` : ""}`)}
    <ul class="mt-3 space-y-2">
      ${picked.length
        ? picked.map((room) => overviewRow(room, note(room))).join("")
        : `<li class="rounded-xl bg-stone-50 px-4 py-3 text-sm text-stone-400">${empty}</li>`}
    </ul>`;
  panelBody.innerHTML = `
    <h2 class="text-2xl font-semibold tracking-tight text-stone-900">Today</h2>
    <p class="mt-1 text-sm text-stone-500">${todayLabel()}</p>
    <div class="mt-5 grid grid-cols-2 gap-3">
      ${stat("Occupied", count((room) => room.status === "occupied"), STATUS.occupied.dot)}
      ${stat("To clean", count((room) => room.status === "dirty"), STATUS.dirty.dot)}
      ${stat("Ready", count((room) => room.status === "ready"), STATUS.ready.dot)}
      ${stat("Open tasks", rooms.reduce((sum, room) => sum + room.open_task_count, 0), "bg-stone-800")}
    </div>
    ${list("Arriving today", rooms.filter((room) => room.arriving_today && room.status !== "occupied"), "No more arrivals today")}
    ${list("Coming up", comingUp(), "No arrivals booked after today", (room) => arrivalWhen(room).replace(/^t/, "T"))}
    ${list("Needs review", rooms.filter((room) => room.needs_review), "Nothing waiting for review")}
    ${list("Dirty with no cleaner", rooms.filter((room) => room.status === "dirty" && !room.cleaner_name), "Every dirty room has a cleaner")}
    <p class="mt-8 text-center text-xs text-stone-400">Pick a room to manage it · press / to search</p>`;
}

function comingUp() {
  return rooms
    .filter((room) => room.status !== "occupied" && room.days_until_arrival > 0)
    .sort((a, b) => a.days_until_arrival - b.days_until_arrival);
}

function overviewRow(room, note) {
  return `
    <li>
      <button data-room="${esc(room.number)}"
              class="flex w-full items-center gap-3 rounded-xl bg-white px-4 py-3 text-left text-sm ring-1 ring-stone-200 transition
                     hover:bg-stone-50 hover:ring-stone-300 active:scale-[0.99]">
        <span class="h-2.5 w-2.5 rounded-full ${STATUS[room.status].dot}"></span>
        <span class="font-semibold tabular-nums text-stone-900">${esc(room.number)}</span>
        <span class="min-w-0 flex-1 truncate text-stone-500">${esc(guestLabel(room))}</span>
        <span class="text-xs text-stone-400">${esc(note)}</span>
      </button>
    </li>`;
}

function closeButton() {
  return `<button data-close aria-label="Close"
                  class="-m-2 rounded-full p-2 text-stone-400 transition hover:bg-stone-100 hover:text-stone-700">${icon("close", "h-6 w-6")}</button>`;
}

function sectionTitle(text) {
  return `<h3 class="mt-7 text-xs font-semibold uppercase tracking-wider text-stone-400">${text}</h3>`;
}

function renderPanel(room) {
  const status = STATUS[room.status];
  const tasks = room.open_tasks.length
    ? room.open_tasks.map(taskItem).join("")
    : `<li class="rounded-xl bg-stone-50 p-4 text-center text-sm text-stone-400">No open tasks</li>`;
  panelBody.innerHTML = `
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <h2 class="text-2xl font-semibold tracking-tight text-stone-900">Room ${esc(room.number)}</h2>
        <div class="mt-2 flex flex-wrap items-center gap-2 text-sm text-stone-500">
          ${badge(status.label, status.pill)}
          <span class="truncate">${esc(guestLabel(room))}</span>
          ${arrivalBadge(room)}
        </div>
      </div>
      ${closeButton()}
    </div>

    <p class="mt-5 rounded-xl bg-stone-50 px-4 py-3 text-sm text-stone-600">${status.hint}</p>
    <div class="mt-3">${nextStep(room)}</div>

    ${room.status !== "occupied" ? sectionTitle("Next guest arrives") + `<div class="mt-3">${arrivalForm(room)}</div>` : ""}

    ${room.status === "occupied"
      ? sectionTitle("Guest name") +
        `<div class="mt-3">${guestNameForm("rename", room.guest_name, "Save", "check", "bg-stone-900 hover:bg-stone-800")}</div>`
      : ""}

    ${sectionTitle("Cleaner")}
    <div class="mt-3 flex flex-wrap gap-2">${cleanerChips(room.cleaner_name)}</div>

    ${sectionTitle(`Open tasks${room.open_tasks.length ? ` · ${room.open_tasks.length}` : ""}`)}
    <ul class="mt-3 space-y-2">${tasks}</ul>

    ${sectionTitle("Guest request")}
    <form data-action="guest-request" class="mt-3">
      <label for="guest-message" class="sr-only">What did the guest ask for?</label>
      <textarea id="guest-message" name="message" rows="3" maxlength="500" required
                placeholder="What did the guest ask for?"
                class="w-full resize-none rounded-xl border-0 bg-stone-50 p-3 text-base ring-1 ring-stone-200 transition
                       placeholder:text-stone-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-stone-900 md:text-sm"></textarea>
      <div class="chip-row mt-2 flex gap-2 overflow-x-auto">
        ${QUICK_REQUESTS.map(
          (text) => `<button type="button" data-quick="${esc(text)}"
                       class="shrink-0 whitespace-nowrap rounded-full bg-stone-100 px-2.5 py-1.5 text-xs font-medium text-stone-600 transition hover:bg-stone-200 active:scale-95">+ ${esc(text)}</button>`,
        ).join("")}
      </div>
      <button type="submit"
              class="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-stone-900 py-3.5 text-sm font-semibold text-white
                     shadow-sm transition hover:bg-stone-800 active:scale-[0.98] disabled:opacity-70">
        ${icon("sparkle")} Add request
      </button>
      <p class="mt-2 text-center text-xs text-stone-400">AI turns it into tasks. Anything unclear goes to review.</p>
      <div data-result aria-live="polite"></div>
    </form>`;
  panelBody.querySelectorAll(".chip-row").forEach(markHiddenChips);
}

// Suggestion chips stay on one line however many there are. When they don't
// all fit, the row scrolls sideways and fades on the side that has more.
function markHiddenChips(row) {
  const end = row.scrollWidth - row.clientWidth;
  row.classList.toggle("more-left", row.scrollLeft > 1);
  row.classList.toggle("more-right", row.scrollLeft < end - 1);
}

// The one action that fits the room's status: dirty -> clean it,
// occupied -> check the guest out, ready -> check a new guest in.
function nextStep(room) {
  if (room.status === "dirty") {
    return actionButton("clean", "Mark cleaned", "cleaned", "bg-emerald-600 hover:bg-emerald-700");
  }
  if (room.status === "occupied") {
    return actionButton("checkout", "Check out", "door", "bg-sky-600 hover:bg-sky-700");
  }
  return guestNameForm("checkin", "", "Check in", "checkin", "bg-violet-600 hover:bg-violet-700");
}

function actionButton(action, label, iconName, colors) {
  return `
    <button data-action="${action}"
            class="flex w-full items-center justify-center gap-2 rounded-xl py-3.5 text-sm font-semibold text-white shadow-sm
                   transition active:scale-[0.98] disabled:opacity-60 ${colors}">
      ${icon(iconName)} ${label}
    </button>`;
}

function guestNameForm(action, name, label, iconName, colors) {
  return `
    <form data-action="${action}" class="flex gap-2">
      <label for="guest-name" class="sr-only">Guest name</label>
      <input id="guest-name" name="guest_name" value="${esc(name)}" required maxlength="100" autocomplete="off"
             placeholder="Guest name"
             class="min-w-0 flex-1 rounded-xl border-0 bg-stone-50 px-3 py-3 text-base ring-1 ring-stone-200 transition
                    placeholder:text-stone-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-stone-900 md:text-sm">
      <button type="submit"
              class="flex shrink-0 items-center gap-2 rounded-xl px-4 text-sm font-semibold text-white shadow-sm transition
                     active:scale-[0.97] disabled:opacity-60 ${colors}">
        ${icon(iconName)} ${label}
      </button>
    </form>`;
}

// When the next guest is due, so staff can see which rooms to get ready first.
function arrivalForm(room) {
  const chip = "shrink-0 whitespace-nowrap rounded-full bg-stone-100 px-2.5 py-1.5 text-xs font-medium text-stone-600 transition hover:bg-stone-200 active:scale-95";
  return `
    <form data-action="arrival">
      <div class="flex gap-2">
        <label for="arrival-date" class="sr-only">Next guest arrives on</label>
        <input id="arrival-date" name="arrival_date" type="date" min="${TODAY}" value="${esc(room.arrival_date || "")}"
               class="min-w-0 flex-1 rounded-xl border-0 bg-stone-50 px-3 py-3 text-base text-stone-800 ring-1 ring-stone-200 transition
                      focus:bg-white focus:outline-none focus:ring-2 focus:ring-stone-900 md:text-sm">
        <button type="submit"
                class="flex shrink-0 items-center gap-2 rounded-xl bg-stone-900 px-4 text-sm font-semibold text-white shadow-sm
                       transition hover:bg-stone-800 active:scale-[0.97] disabled:opacity-60">
          ${icon("check")} Save
        </button>
      </div>
      <div class="chip-row mt-2 flex gap-2 overflow-x-auto">
        <button type="button" data-arrival-in="0" class="${chip}">Today</button>
        <button type="button" data-arrival-in="1" class="${chip}">Tomorrow</button>
        ${room.arrival_date ? `<button type="button" data-action="clear-arrival" class="${chip}">Clear date</button>` : ""}
      </div>
    </form>`;
}

function cleanerChips(current) {
  const names = current && !CLEANERS.includes(current) ? [...CLEANERS, current] : CLEANERS;
  return ["", ...names]
    .map((name) => {
      const chosen = name === (current || "");
      const look = chosen ? "bg-stone-900 text-white ring-stone-900" : "bg-white text-stone-700 ring-stone-200 hover:bg-stone-50";
      return `
        <button data-action="assign" data-cleaner="${esc(name)}" aria-pressed="${chosen}"
                class="rounded-full px-4 py-2 text-sm font-medium ring-1 transition active:scale-95 disabled:opacity-60 ${look}">
          ${name ? esc(name) : "Unassigned"}
        </button>`;
    })
    .join("");
}

function taskItem(task) {
  const review = task.needs_review ? badge("Needs review", "bg-amber-100 text-amber-800") : "";
  return `
    <li class="flex items-start gap-3 rounded-xl bg-white p-3 ring-1 ring-stone-200">
      <div class="min-w-0 flex-1 text-sm">
        <p class="break-words text-stone-800">${esc(task.note)}</p>
        <p class="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-stone-500">
          ${task.kind === "cleaning" ? "Cleaning" : "Guest request"}${review}
        </p>
      </div>
      <button data-action="done" data-task="${task.id}" aria-label="Mark done: ${esc(task.note)}"
              class="flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-sm font-medium text-stone-700 ring-1 ring-stone-300
                     transition hover:bg-emerald-50 hover:text-emerald-700 hover:ring-emerald-300 active:scale-95">
        ${icon("check", "h-4 w-4")} Done
      </button>
    </li>`;
}

function requestResult(result) {
  const sorted = !result.needs_review;
  const title = sorted
    ? result.tasks.length ? `Added ${plural(result.tasks.length, "task")}` : "Nothing to add"
    : "Added for staff to review";
  return `
    <div class="rise mt-3 flex gap-3 rounded-xl p-3 text-sm ${sorted ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}">
      ${icon(sorted ? "check" : "alert")}
      <div><p class="font-semibold">${title}</p>${result.notes ? `<p class="mt-0.5 opacity-80">${esc(result.notes)}</p>` : ""}</div>
    </div>`;
}

// ---- Actions ----

async function runAction(control, request, successMessage) {
  control.disabled = true;
  try {
    const result = await request();
    await Promise.all([refreshPanel({ sent: control.form?.dataset.action }), loadBoard()]);
    if (successMessage) showToast(successMessage, "success");
    return result;
  } catch (error) {
    showToast(error.message);
    control.disabled = false;
  }
}

function roomPath(action) {
  return `/api/rooms/${encodeURIComponent(openRoomNumber)}/${action}`;
}

async function completeTask(button, taskId) {
  const item = button.closest("li");
  button.className = "flex shrink-0 items-center gap-1 rounded-full bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white";
  const result = await runAction(button, async () => {
    const task = await api(`/api/tasks/${taskId}/done`, { method: "POST" });
    item.classList.add("leave");
    await wait(200);
    return task;
  });
  if (!result) refreshPanel(); // put the button back as the server has it
}

function addQuickRequest(text) {
  const field = panelBody.querySelector("#guest-message");
  field.value = [field.value.trim(), text].filter(Boolean).join(", ");
}

panelBody.addEventListener("click", (event) => {
  const roomLink = event.target.closest("[data-room]");
  if (roomLink) return openRoom(roomLink.dataset.room);
  const quick = event.target.closest("[data-quick]");
  if (quick) return addQuickRequest(quick.dataset.quick);
  const day = event.target.closest("[data-arrival-in]");
  if (day) {
    day.form.arrival_date.value = addDays(TODAY, Number(day.dataset.arrivalIn));
    return day.form.requestSubmit();
  }

  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const { action, task, cleaner } = button.dataset;
  const number = openRoomNumber;
  if (action === "clean") {
    runAction(button, () => api(roomPath("clean"), { method: "POST" }), `Room ${number} is ready`);
  } else if (action === "checkout") {
    runAction(button, () => api(roomPath("checkout"), { method: "POST" }), `Room ${number} checked out and needs cleaning`);
  } else if (action === "assign" && button.getAttribute("aria-pressed") !== "true") {
    const message = cleaner ? `${cleaner} is on room ${number}` : `Room ${number} has no cleaner now`;
    runAction(button, () => api(roomPath("assign"), { method: "POST", body: { cleaner_name: cleaner || null } }), message);
  } else if (action === "done") {
    completeTask(button, task);
  } else if (action === "clear-arrival") {
    runAction(button, () => api(roomPath("arrival"), { method: "POST", body: { arrival_date: null } }),
      `Room ${number} has no arrival date now`);
  }
});

// Scroll events don't bubble, so listen while they travel down instead.
panelBody.addEventListener("scroll", (event) => {
  if (event.target.classList?.contains("chip-row")) markHiddenChips(event.target);
}, true);

// A mouse wheel scrolls up and down; over a chip row that is too long, use it to move the row sideways.
panelBody.addEventListener("wheel", (event) => {
  const row = event.target.closest(".chip-row");
  if (!row || row.scrollWidth <= row.clientWidth || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
  const end = row.scrollWidth - row.clientWidth;
  const atEdge = (event.deltaY < 0 && row.scrollLeft <= 0) || (event.deltaY > 0 && row.scrollLeft >= end - 1);
  if (atEdge) return; // let the panel scroll on as usual
  event.preventDefault();
  row.scrollLeft += event.deltaY;
}, { passive: false });

window.addEventListener("resize", () => panelBody.querySelectorAll(".chip-row").forEach(markHiddenChips));

panelBody.addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target;
  if (form.dataset.action === "guest-request") addGuestRequest(form);
  else if (form.dataset.action === "arrival") saveArrival(form);
  else saveGuestName(form);
});

// Check a guest in to a ready room, or add/fix the name of the guest staying.
function saveGuestName(form) {
  const name = form.guest_name.value.trim();
  const button = form.querySelector('button[type="submit"]');
  const number = openRoomNumber;
  if (!name) {
    form.guest_name.focus();
    return showToast("Type the guest's name first");
  }
  if (form.dataset.action === "checkin") {
    runAction(button, () => api(roomPath("checkin"), { method: "POST", body: { guest_name: name } }),
      `${name} checked in to room ${number}`);
  } else if (name !== form.guest_name.defaultValue) {
    runAction(button, () => api(roomPath("guest"), { method: "POST", body: { guest_name: name } }),
      `Guest name saved for room ${number}`);
  }
}

async function saveArrival(form) {
  const date = form.arrival_date.value;
  const number = openRoomNumber;
  if (!date) {
    form.arrival_date.focus();
    return showToast("Pick the day the next guest arrives");
  }
  const button = form.querySelector('button[type="submit"]');
  const room = await runAction(button, () => api(roomPath("arrival"), { method: "POST", body: { arrival_date: date } }));
  if (room) showToast(`Room ${number}: next guest arrives ${arrivalWhen(room)}`, "success");
}

async function addGuestRequest(form) {
  const button = form.querySelector('button[type="submit"]');
  const message = form.message.value.trim();
  if (!message) return;
  const label = button.innerHTML;
  button.innerHTML = `${SPINNER} Sorting the request…`;
  const result = await runAction(button, () =>
    api("/api/guest-request", { method: "POST", body: { room_number: openRoomNumber, message } }),
  );
  if (!result) {
    button.innerHTML = label;
    return;
  }
  // The panel has been re-rendered, so look the result spot up again.
  panelBody.querySelector("[data-result]").innerHTML = requestResult(result);
}

panel.addEventListener("click", (event) => {
  if (event.target.closest("[data-close]")) closePanel();
});

// Drag the handle down to close the sheet on a phone.
const dragHandle = panel.querySelector("[data-drag]");
let dragStartY = null;
dragHandle.addEventListener("touchstart", (event) => {
  dragStartY = event.touches[0].clientY;
  sheet.style.transition = "none";
}, { passive: true });
dragHandle.addEventListener("touchmove", (event) => {
  const distance = Math.max(0, event.touches[0].clientY - dragStartY);
  sheet.style.transform = `translateY(${distance}px)`;
}, { passive: true });
dragHandle.addEventListener("touchend", (event) => {
  const distance = event.changedTouches[0].clientY - dragStartY;
  sheet.style.transition = "";
  sheet.style.transform = "";
  if (distance > 80) closePanel();
});

// ---- Board events ----

board.addEventListener("click", (event) => {
  const card = event.target.closest("[data-room]");
  if (card) openRoom(card.dataset.room);
});

tabs.addEventListener("click", (event) => {
  const tab = event.target.closest("[data-tab]");
  if (tab) switchTab(tab.dataset.tab);
});

// Swipe left or right on a phone to move between tabs.
let swipeStart = null;
board.addEventListener("touchstart", (event) => {
  swipeStart = { x: event.touches[0].clientX, y: event.touches[0].clientY };
}, { passive: true });
board.addEventListener("touchend", (event) => {
  if (!swipeStart || !isPhone()) return;
  const dx = event.changedTouches[0].clientX - swipeStart.x;
  const dy = event.changedTouches[0].clientY - swipeStart.y;
  swipeStart = null;
  if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return; // a scroll, not a swipe
  const next = STATUSES[STATUSES.indexOf(activeTab) + (dx < 0 ? 1 : -1)];
  if (next) switchTab(next);
});

search.addEventListener("input", renderBoard);

boardError.addEventListener("click", (event) => {
  if (!event.target.closest("[data-retry]")) return;
  boardError.textContent = "Trying again…";
  loadBoard();
});

refreshButton.addEventListener("click", async () => {
  const arrows = refreshButton.querySelector("svg");
  arrows.classList.add("animate-spin");
  await Promise.all([loadBoard(), refreshPanel(), wait(500)]);
  arrows.classList.remove("animate-spin");
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && openRoomNumber) closePanel();
  const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName);
  if (event.key === "/" && (!openRoomNumber || isDocked()) && !typing) {
    event.preventDefault();
    search.focus();
  }
});

// Keep the board current while the page is on screen, so several staff see
// each other's changes without tapping Refresh.
setInterval(() => {
  if (!document.hidden) loadBoard({ quiet: true });
}, AUTO_REFRESH_MS);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) loadBoard({ quiet: true });
});

// Crossing the laptop width while the page is open: switch between the
// docked column and the phone/tablet sheet without losing the open room.
function placePanel() {
  if (isDocked()) {
    panel.hidden = false;
    app.inert = false;
    document.body.classList.remove("overflow-hidden");
    if (!openRoomNumber) renderOverview();
  } else if (openRoomNumber) {
    panel.hidden = false;
    panel.classList.add("open");
    app.inert = true;
    document.body.classList.add("overflow-hidden");
  } else {
    panel.classList.remove("open");
    panel.hidden = true;
  }
}
wideScreen.addEventListener("change", placePanel);

showTab(activeTab);
placePanel();
loadBoard();
