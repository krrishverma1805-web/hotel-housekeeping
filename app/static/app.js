// Board page. Every change goes through the JSON API, then the board and
// the open panel are reloaded from the server so they never drift apart.

const board = document.getElementById("board");
const boardStatus = document.getElementById("board-status");
const panel = document.getElementById("panel");
const panelBody = document.getElementById("panel-body");
const toast = document.getElementById("toast");

const STATUSES = ["occupied", "dirty", "ready"];
const STATUS_STYLE = {
  occupied: "border-l-sky-400",
  dirty: "border-l-amber-400",
  ready: "border-l-emerald-400",
};

let openRoomNumber = null;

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

function guestLabel(room) {
  if (room.guest_name) return room.guest_name;
  return room.status === "occupied" ? "Guest (no name given)" : "No guest";
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function showToast(message) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => (toast.hidden = true), 4000);
}

// ---- Board ----

async function loadBoard() {
  try {
    renderBoard(await api("/api/rooms"));
    boardStatus.hidden = true;
    board.hidden = false;
  } catch (error) {
    if (!board.hidden) return showToast(`Couldn't refresh the board: ${error.message}`);
    boardStatus.innerHTML = `
      <p>Couldn't load rooms: ${esc(error.message)}</p>
      <button data-retry class="mt-3 rounded-lg bg-stone-800 px-4 py-2 text-white">Try again</button>`;
  }
}

function renderBoard(rooms) {
  for (const status of STATUSES) {
    const inColumn = rooms.filter((room) => room.status === status);
    board.querySelector(`[data-count="${status}"]`).textContent = inColumn.length;
    board.querySelector(`[data-column="${status}"]`).innerHTML = inColumn.length
      ? inColumn.map(roomCard).join("")
      : `<li class="rounded-xl border border-dashed border-stone-300 p-4 text-sm text-stone-400">No rooms</li>`;
  }
}

function roomCard(room) {
  const arriving = room.arriving_today
    ? `<span class="rounded-full bg-violet-100 px-2 py-0.5 text-xs text-violet-800">Arriving today</span>`
    : "";
  const review = room.needs_review
    ? `<span class="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">Needs review</span>`
    : "";
  return `
    <li>
      <button data-room="${esc(room.number)}"
              class="w-full rounded-xl border border-l-4 border-stone-200 ${STATUS_STYLE[room.status]} bg-white p-3 text-left hover:shadow-sm">
        <div class="flex items-center justify-between gap-2">
          <span class="text-base font-semibold">${esc(room.number)}</span>
          <span class="flex gap-1">${review}${arriving}</span>
        </div>
        <p class="mt-1 text-sm text-stone-700">${esc(guestLabel(room))}</p>
        <p class="mt-1 text-xs text-stone-500">
          ${esc(room.cleaner_name || "No cleaner")} · ${plural(room.open_task_count, "open task")}
        </p>
      </button>
    </li>`;
}

// ---- Room panel ----

async function openRoom(number) {
  openRoomNumber = number;
  panel.hidden = false;
  panelBody.innerHTML = `<p class="py-8 text-center text-sm text-stone-500">Loading room ${esc(number)}…</p>`;
  await refreshPanel();
}

async function refreshPanel() {
  if (!openRoomNumber) return;
  try {
    renderPanel(await api(`/api/rooms/${encodeURIComponent(openRoomNumber)}`));
  } catch (error) {
    panelBody.innerHTML = `
      <div class="flex justify-end"><button data-close class="px-2 text-stone-500" aria-label="Close">✕</button></div>
      <p class="py-6 text-center text-sm text-red-700">Couldn't load this room: ${esc(error.message)}</p>`;
  }
}

function closePanel() {
  openRoomNumber = null;
  panel.hidden = true;
}

function renderPanel(room) {
  const tasks = room.open_tasks.length
    ? room.open_tasks.map(taskItem).join("")
    : `<li class="text-sm text-stone-400">No open tasks</li>`;
  panelBody.innerHTML = `
    <div class="flex items-start justify-between">
      <div>
        <h2 class="text-xl font-semibold">Room ${esc(room.number)}</h2>
        <p class="text-sm text-stone-500"><span class="capitalize">${esc(room.status)}</span> · ${esc(guestLabel(room))}</p>
      </div>
      <button data-close class="px-2 text-xl text-stone-500" aria-label="Close">✕</button>
    </div>

    <label class="mt-5 block text-sm font-medium">Cleaner
      <select data-action="assign" class="mt-1 w-full rounded-lg border border-stone-300 bg-white p-2.5">
        ${cleanerOptions(room.cleaner_name)}
      </select>
    </label>

    <div class="mt-4 grid grid-cols-2 gap-2">
      ${actionButton("clean", "Mark cleaned", room.status === "dirty")}
      ${actionButton("checkout", "Check out", room.status === "occupied")}
    </div>

    <h3 class="mt-6 text-sm font-medium">Open tasks</h3>
    <ul class="mt-2 space-y-2">${tasks}</ul>

    <form data-action="guest-request" class="mt-6">
      <label for="guest-message" class="text-sm font-medium">Guest request</label>
      <textarea id="guest-message" name="message" rows="3" maxlength="500" required
                placeholder="e.g. Extra towels please, and skip cleaning today"
                class="mt-1 w-full rounded-lg border border-stone-300 p-2.5 text-sm"></textarea>
      <button type="submit" class="mt-2 w-full rounded-lg bg-stone-800 py-3 text-sm font-medium text-white disabled:opacity-50">
        Add request
      </button>
      <p data-result class="mt-2 text-sm text-stone-600"></p>
    </form>`;
}

function cleanerOptions(current) {
  const names = current && !CLEANERS.includes(current) ? [...CLEANERS, current] : CLEANERS;
  return [`<option value="">Unassigned</option>`]
    .concat(names.map((name) => `<option ${name === current ? "selected" : ""}>${esc(name)}</option>`))
    .join("");
}

function actionButton(action, label, enabled) {
  return `
    <button data-action="${action}" ${enabled ? "" : "disabled"}
            class="rounded-lg border border-stone-300 py-3 text-sm font-medium hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-40">
      ${label}
    </button>`;
}

function taskItem(task) {
  const review = task.needs_review
    ? `<span class="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">Needs review</span>`
    : "";
  return `
    <li class="flex items-start justify-between gap-3 rounded-lg border border-stone-200 p-3">
      <div class="min-w-0 text-sm">
        <p class="break-words">${esc(task.note)}</p>
        <p class="mt-1 text-xs text-stone-500">${task.kind === "cleaning" ? "Cleaning" : "Request"}${review}</p>
      </div>
      <button data-action="done" data-task="${task.id}"
              class="shrink-0 rounded-lg border border-stone-300 px-3 py-2 text-sm hover:bg-stone-50 disabled:opacity-40">Done</button>
    </li>`;
}

// ---- Actions ----

async function runAction(control, request) {
  control.disabled = true;
  try {
    const result = await request();
    await Promise.all([refreshPanel(), loadBoard()]);
    return result;
  } catch (error) {
    showToast(error.message);
    control.disabled = false;
  }
}

function roomPath(action) {
  return `/api/rooms/${encodeURIComponent(openRoomNumber)}/${action}`;
}

panelBody.addEventListener("change", (event) => {
  const select = event.target.closest('[data-action="assign"]');
  if (!select) return;
  runAction(select, () => api(roomPath("assign"), { method: "POST", body: { cleaner_name: select.value || null } }));
});

panelBody.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const { action, task } = button.dataset;
  if (action === "clean" || action === "checkout") {
    runAction(button, () => api(roomPath(action), { method: "POST" }));
  } else if (action === "done") {
    runAction(button, () => api(`/api/tasks/${task}/done`, { method: "POST" }));
  }
});

panelBody.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const button = form.querySelector('button[type="submit"]');
  const message = form.message.value.trim();
  if (!message) return;
  button.textContent = "Adding…";
  const result = await runAction(button, () =>
    api("/api/guest-request", { method: "POST", body: { room_number: openRoomNumber, message } }),
  );
  if (!result) {
    button.textContent = "Add request";
    return;
  }
  // The panel has been re-rendered, so look the result line up again.
  const summary = result.needs_review
    ? "Added for staff to review."
    : `Added ${plural(result.tasks.length, "task")}.`;
  panelBody.querySelector("[data-result]").textContent = [summary, result.notes].filter(Boolean).join(" ");
});

panel.addEventListener("click", (event) => {
  if (event.target.closest("[data-close]")) closePanel();
});

board.addEventListener("click", (event) => {
  const card = event.target.closest("[data-room]");
  if (card) openRoom(card.dataset.room);
});

boardStatus.addEventListener("click", (event) => {
  if (event.target.closest("[data-retry]")) {
    boardStatus.textContent = "Loading rooms…";
    loadBoard();
  }
});

document.getElementById("refresh").addEventListener("click", () => Promise.all([loadBoard(), refreshPanel()]));

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !panel.hidden) closePanel();
});

loadBoard();
