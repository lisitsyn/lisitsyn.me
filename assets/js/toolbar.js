/* The status bar: today's date in OpenTTD's long date format, updated at
 * midnight, and the news panel, blank unless the game is paused
 * (STR_STATUSBAR_PAUSED). The pause state lives in assets/js/pause.js
 * (PauseControl), which announces changes with a "pausechange" event. */
(function () {
  "use strict";
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var PAUSED_TEXT = "*  *  PAUSED  *  *";

  /* STR_DAY_NUMBER_1ST .. 31ST */
  function ordinal(day) {
    if (day % 10 === 1 && day !== 11) return day + "st";
    if (day % 10 === 2 && day !== 12) return day + "nd";
    if (day % 10 === 3 && day !== 13) return day + "rd";
    return day + "th";
  }

  var date = document.getElementById("statusbar-date");
  if (date) {
    (function update() {
      var now = new Date();
      date.textContent = ordinal(now.getDate()) + " " + MONTHS[now.getMonth()] + " " + now.getFullYear();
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
})();

/* The manager window (#holster): WINDOW_OPEN or WINDOW_CLOSED. Its close
 * box closes it; the toolbar's manager button opens it again, like the
 * company button opens the company window in OpenTTD. Focus moves to the
 * control that brings it back. */
(function () {
  "use strict";
  var WINDOW_OPEN = "open", WINDOW_CLOSED = "closed";
  var win = document.getElementById("holster");
  var closeBox = win && win.querySelector(".closebox"), opener = document.getElementById("manager-button");
  if (!win) return;
  var state = WINDOW_OPEN;
  function set(next) {
    if (next === state) return;
    state = next;
    win.hidden = state === WINDOW_CLOSED;
    if (opener) opener.setAttribute("aria-expanded", String(state === WINDOW_OPEN));
    var focus = state === WINDOW_OPEN ? closeBox : opener;
    if (focus) focus.focus();
  }
  if (closeBox) closeBox.addEventListener("click", function () { set(WINDOW_CLOSED); });
  if (opener) opener.addEventListener("click", function () { set(WINDOW_OPEN); });
})();

/* Close the toolbar's help menu (a <details> dropdown) on a click outside it
 * or on Escape, like OpenTTD's dropdown menus. */
(function () {
  "use strict";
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
})();
