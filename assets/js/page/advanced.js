/*
 * The advanced window, opened from the settings menu: a checkbox per flag of
 * ADVANCED (settings.js), remembered like the menu's. Most take effect at
 * once; for the others there is a button that loads the page again, on the
 * same map at the same place.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ADVANCED, checkboxItem, resetAdvanced, setOn, waitsForLoad, willBeOn } from "./settings.js";

/* The address's query `query` for the map of `seed` again, at `tile`, if
 * known, without the flags it had, as the window's are what counts. */
export function sameMapQuery(query, seed, tile) {
  const params = new URLSearchParams(query);
  ["wireframe", "gpu"].forEach((name) => { params.delete(name); });
  params.set("seed", String(seed));
  if (tile) params.set("at", `${tile.x},${tile.y}`);
  return `?${params.toString().replace(/%2C/g, ",").replace(/%3A/g, ":")}`;
}

/* The window `win` (#advanced), open from the start if `open` (keep.js);
 * reload() loads the page again. Returns what opens it, for the settings
 * menu `menu`. */
export function attachAdvanced(win, menu, reload, open) {
  if (!win) return () => {};
  const body = win.querySelector(".flags"), again = win.querySelector(".reload"), closeBox = win.querySelector(".closebox");
  function draw() {
    body.replaceChildren(...ADVANCED.flatMap(([heading, flags]) => {
      const title = document.createElement("h3"), list = document.createElement("ul");
      title.textContent = heading;
      list.append(...flags.map(([bit, name]) => checkboxItem(name, willBeOn(bit), (on) => {
        setOn(bit, on);
        again.hidden = !waitsForLoad();
      })));
      return [title, list];
    }));
    again.hidden = !waitsForLoad();
  }
  function close() {
    win.hidden = true;
    menu.querySelector("summary").focus();
  }
  function show() {
    draw();
    win.hidden = false;
  }
  closeBox.addEventListener("click", close);
  win.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  win.querySelector(".reset").addEventListener("click", () => {
    resetAdvanced();
    draw();
  });
  again.addEventListener("click", reload);
  if (open) show();
  return () => {
    show();
    closeBox.focus();
  };
}
