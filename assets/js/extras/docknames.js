/*
 * The names of where ships stop: the towns' docks (world/ports.js), the oil
 * refineries' and the oil rigs (world/oilrigs.js), each on a sign over it, as
 * OpenTTD has its stations'. They are odd ones, an unlikely temper
 * and who has it, so each is easy to tell from the others and to tell others of;
 * dealt by the map's seed, as the towns' names are (townnames.js), so a map's link
 * always shows the same. The sea lanes (sealanes.js) and the diagnostics
 * report (page/report.js) call them by these names too.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { SHOW_TOWN_NAMES, isOn } from "../page/settings.js";
import { rigDock } from "../world/oilrigs.js";
import { docksOf } from "../world/ports.js";
import { makeRandom } from "../world/random.js";
import { signCanvas } from "./money.js";

export const dockNameMethods = {};

export const TEMPERS = [
  "Grumpy", "Tipsy", "Bashful", "Soggy", "Wobbly", "Smug", "Haunted", "Forgetful", "Sleepy", "Nosy", "Rusty", "Giddy",
  "Pompous", "Sulky", "Dizzy", "Jolly", "Crooked", "Peckish", "Barmy", "Cheeky", "Gloomy", "Fidgety", "Bearded", "Suspicious",
];
export const CHARACTERS = [
  "Herring", "Puffin", "Barnacle", "Walrus", "Kipper", "Limpet", "Haddock", "Otter", "Pelican", "Lobster", "Whelk", "Cormorant",
  "Anchovy", "Turnip", "Teapot", "Crumpet", "Badger", "Mackerel", "Seahorse", "Gannet", "Pickle", "Trombone", "Bucket", "Oyster",
];
/* The signs' colour, the sea's, so they are not taken for the mail truck's; and screen
 * pixels at 1x from the middle of what they name up to their bottom. */
const SIGN_FILL = "#1c4468", SIGN_LIFT = 30;

/* Every ship stop of world w, as { x, y, name, middle }, `middle` in tiles: no two share
 * either word, while those last. */
export function shipStops(w) {
  if (w.shipStops) return w.shipStops;
  const rnd = makeRandom(w.seed ^ 0xD0C5), refineries = new Set((w.refineries || []).map((r) => r.dock));
  const dealt = (words) => {
    let pool = [];
    return () => {
      if (!pool.length) pool = words.slice();
      return pool.splice(rnd.range(pool.length), 1)[0];
    };
  };
  const temper = dealt(TEMPERS), character = dealt(CHARACTERS);
  const named = (stop, kind, middle) => ({ x: stop.x, y: stop.y, name: `${temper()} ${character()} ${kind}`, middle });
  w.shipStops = docksOf(w).map((d) => named(d, refineries.has(d) ? "Refinery" : "Dock", d.pier))
    .concat((w.rigs || []).map((r) => named(rigDock(r), "Rig", [r.x + 1, r.y + 1])));
  return w.shipStops;
}

/* The name of ship stop `stop` of world w, a dock or a rig's (rigDock()). */
export function stopName(w, stop) {
  return shipStops(w).find((s) => s.x === stop.x && s.y === stop.y)?.name;
}

/* The signs in view, as townLabelSprites() has the towns' names, and shown with those; but
 * not where a sea lane's name, which has the same on it, is in the way. */
dockNameMethods.dockSignSprites = function () {
  if (!this.townLabels || !isOn(SHOW_TOWN_NAMES)) return [];
  const w = this.world, s = this.scale, W = this.canvas.width, H = this.canvas.height, out = [], lanes = this.laneNameSprites();
  shipStops(w).forEach((stop) => {
    const c = stop.sign || (stop.sign = signCanvas(stop.name, SIGN_FILL)), [px, py] = this.canvasPoint(stop.middle[0] * 16 + 8, stop.middle[1] * 16 + 8, 0), dw = c.width * s, dh = c.height * s;
    const x = Math.round(px - dw / 2), y = Math.round(py - SIGN_LIFT * s - dh);
    if (x + dw < 0 || x > W || y + dh < 0 || y > H) return;
    if (lanes.some(({ e }) => x < e[5] + e[7] && e[5] < x + dw && y < e[6] + e[8] && e[6] < y + dh)) return;
    out.push({ e: [c, 0, 0, c.width, c.height, x, y, dw, dh], over: true, glow: true });
  });
  return out;
};
