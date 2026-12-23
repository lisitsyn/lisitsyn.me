/*
 * The map's clock: the status bar's date panel shows the map's date and
 * time (mapTime() in daylight.js), and a press on it opens the time
 * window (#clock), whose slider stops the clock at another time of day,
 * the light following (daylight.js), and whose Now button sets it going
 * again with the visitor's own clock.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { longDate } from "./date.js";
import { chooseTime, chosenTime, mapTime, onTimeChange } from "./daylight.js";

/* "HH:MM", 24-hour, of `date`. */
export function clockTime(date) {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function attachClock(panel, win) {
  if (!panel) return;
  const slider = win?.querySelector("input"), shown = win?.querySelector(".time");
  const now = win?.querySelector(".now"), closeBox = win?.querySelector(".closebox");
  function show(date) {
    panel.textContent = `${longDate(date)}  ${clockTime(date)}`;
    if (!win) return;
    shown.textContent = clockTime(date);
    slider.value = String(date.getHours() * 60 + date.getMinutes());
    now.disabled = chosenTime() === null;
  }
  onTimeChange(show);
  show(mapTime());
  if (!win) return;
  function open(on) {
    win.hidden = !on;
    panel.setAttribute("aria-expanded", String(on));
    (on ? slider : panel).focus();
  }
  panel.addEventListener("click", () => { open(win.hidden); });
  closeBox.addEventListener("click", () => { open(false); });
  win.addEventListener("keydown", (e) => { if (e.key === "Escape") open(false); });
  slider.addEventListener("input", () => {
    chooseTime(Number(slider.value));
    show(mapTime());
  });
  now.addEventListener("click", () => {
    chooseTime(null);
    show(mapTime());
  });
}
