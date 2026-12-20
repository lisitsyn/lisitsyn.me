/*
 * The page's OpenTTD-style chrome: status bar, manager window and help
 * menu. main.js starts it with attachToolbar().
 */
import { longDate } from "./date.js";

/* The status bar: today's date in OpenTTD's long date format, updated at
 * midnight, and the news panel, blank unless the game is paused
 * (STR_STATUSBAR_PAUSED). The pause state lives in pause.js
 * (PauseControl), which announces changes with a "pausechange" event;
 * clicking the panel shows the last news (news.js). */
function attachStatusBar() {
  var PAUSED_TEXT = "*  *  PAUSED  *  *";

  var date = document.getElementById("statusbar-date");
  if (date) {
    (function update() {
      var now = new Date();
      date.textContent = longDate(now);
      var midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      window.setTimeout(update, midnight - now + 1000);
    })();
  }

  var news = document.getElementById("statusbar-news");
  if (news) {
    document.addEventListener("pausechange", function (e) {
      news.textContent = e.detail.paused ? PAUSED_TEXT : "";
    });
  }
}

/* The manager window (#holster): WINDOW_OPEN or WINDOW_CLOSED. Its close
 * box closes it; the toolbar's manager button opens it again, like the
 * company button opens the company window in OpenTTD. Focus moves to the
 * control that brings it back, and a "managerchange" event on document
 * tells the map (main.js), so the cat can sit where the window was. */
function attachManagerWindow(closed) {
  var WINDOW_OPEN = "open", WINDOW_CLOSED = "closed";
  var win = document.getElementById("holster");
  var closeBox = win && win.querySelector(".closebox"), opener = document.getElementById("manager-button");
  if (!win) return;
  var state = WINDOW_OPEN;
  function set(next) {
    if (next === state) return;
    state = next;
    win.hidden = state === WINDOW_CLOSED;
    /* As the page started with it (index.html), no longer. */
    document.documentElement.classList.remove("manager-closed");
    if (opener) opener.setAttribute("aria-expanded", String(state === WINDOW_OPEN));
    var focus = state === WINDOW_OPEN ? closeBox : opener;
    if (focus) focus.focus();
    document.dispatchEvent(new CustomEvent("managerchange", { detail: { open: state === WINDOW_OPEN } }));
  }
  if (closeBox) closeBox.addEventListener("click", function () { set(WINDOW_CLOSED); });
  if (opener) opener.addEventListener("click", function () { set(WINDOW_OPEN); });
  /* Closed on the last map (keep.js): closed from the start, focus left alone. */
  if (closed) {
    state = WINDOW_CLOSED;
    win.hidden = true;
    if (opener) opener.setAttribute("aria-expanded", "false");
    document.dispatchEvent(new CustomEvent("managerchange", { detail: { open: false } }));
  }
}

/* Moving the manager window by its caption, as in OpenTTD: DRAG_IDLE until
 * the primary button or a finger goes down on the caption, then DRAG_MOVING
 * with that pointer until it is released or cancelled. The first move takes
 * the window out of the page flow (the "floating" class, position: fixed)
 * where it stands. The whole window stays on screen, between the top of the
 * screen and the status bar, also when the browser window is resized; a
 * window too big to fit is pinned to the top left. */
function attachWindowDrag() {
  var DRAG_IDLE = "idle", DRAG_MOVING = "moving";
  var win = document.getElementById("holster");
  var caption = win && win.querySelector(".caption");
  if (!caption) return;
  var statusbar = document.getElementById("statusbar");
  var drag = { state: DRAG_IDLE, id: null, dx: 0, dy: 0 };

  function moveTo(left, top) {
    var maxLeft = window.innerWidth - win.offsetWidth;
    var maxTop = window.innerHeight - (statusbar ? statusbar.offsetHeight : 0) - win.offsetHeight;
    left = Math.max(Math.min(left, maxLeft), 0);
    top = Math.max(Math.min(top, maxTop), 0);
    win.style.left = Math.round(left) + "px";
    win.style.top = Math.round(top) + "px";
  }

  function float() {
    if (win.classList.contains("floating")) return;
    var r = win.getBoundingClientRect();
    win.style.width = r.width + "px";
    win.classList.add("floating");
    moveTo(r.left, r.top);
  }

  caption.addEventListener("pointerdown", function (e) {
    if (drag.state !== DRAG_IDLE || e.button !== 0) return;
    float();
    var r = win.getBoundingClientRect();
    drag = { state: DRAG_MOVING, id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
    caption.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  caption.addEventListener("pointermove", function (e) {
    if (drag.state !== DRAG_MOVING || e.pointerId !== drag.id) return;
    moveTo(e.clientX - drag.dx, e.clientY - drag.dy);
  });
  function end(e) {
    if (drag.state !== DRAG_MOVING || e.pointerId !== drag.id) return;
    drag = { state: DRAG_IDLE, id: null, dx: 0, dy: 0 };
  }
  caption.addEventListener("pointerup", end);
  caption.addEventListener("pointercancel", end);
  window.addEventListener("resize", function () {
    if (win.classList.contains("floating")) moveTo(win.offsetLeft, win.offsetTop);
  });
}

/* Close the toolbar's help menu (a <details> dropdown) on a click outside it
 * or on Escape, like OpenTTD's dropdown menus. */
function attachHelpMenu() {
  var menu = document.getElementById("help-menu");
  if (!menu) return;
  document.addEventListener("click", function (e) {
    if (menu.open && !menu.contains(e.target)) menu.open = false;
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape" || !menu.open) return;
    menu.open = false;
    menu.querySelector("summary").focus();
  });
}

/* Start the status bar, the manager window and the help menu. */
/* kept: the windows as the last page had them (keep.js), or null. */
export function attachToolbar(kept) {
  attachStatusBar();
  attachManagerWindow(!!kept && !kept.manager);
  attachWindowDrag();
  attachHelpMenu();
}
