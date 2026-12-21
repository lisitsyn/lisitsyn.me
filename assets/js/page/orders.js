/*
 * The cat courier's orders (extras/courier.js) on the page: news in the
 * news window (news.js), "Citizens of <town> demand the cat!" with the
 * reward, or the celebration of a delivery; a yellow arrow at the
 * screen's edge pointing to the landing spot while it is out of view; and,
 * once the first order is in, or from the start with money kept from
 * an earlier visit (balance.js), the money earned in the status bar.
 *
 * The orders are ORDERS_HIDDEN or ORDERS_SHOWN: shown while the visitor
 * flies the helicopter. main.js starts them with attachOrders().
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { loadBalance } from "./balance.js";
import { windowHeight, windowWidth } from "./browser.js";

const ORDERS_HIDDEN = "hidden", ORDERS_SHOWN = "shown";
/* CSS pixels the arrow keeps from the screen's edges: [top, right, bottom,
 * left], clear of the toolbar and the status bar; on screens narrower than
 * NARROW, where the helicopter's controls span about half the width, it
 * also keeps ARROW_GAP above them. */
const ARROW_INSET = [64, 28, 56, 28];
const NARROW = 600, ARROW_GAP = 16;

function dollars(n) {
  return `$${n.toLocaleString("en-GB")}`;
}

/* The window's lines for courier state c, just after delivering order
 * `delivered` (or null). */
export function ordersText(c, delivered) {
  if (delivered) return { head: `Citizens of ${delivered.name} celebrate . . .`, line: `The cat arrives! ${dollars(delivered.reward)} paid.` };
  if (c.order) return { head: `Citizens of ${c.order.name} demand the cat!`, line: `${dollars(c.order.reward)} on delivery` };
  return { head: "No town wants the cat today.", line: "Try a new map." };
}

/* news: what attachNews() returns. */
export function attachOrders(news, arrow, money, view) {
  if (!news || !arrow) return null;
  let state = ORDERS_HIDDEN;
  const kept = loadBalance();
  if (money && kept > 0) {
    money.hidden = false;
    money.textContent = dollars(kept);
  }

  /* Between a delivery and the next order, the celebration stays up. */
  view.onCourierChange = function (c, delivered) {
    if (!delivered && !c.order && c.timer !== null) return;
    const text = ordersText(c, delivered);
    news.show(text.head, text.line);
    if (money) {
      money.hidden = false;
      money.textContent = dollars(c.earned);
    }
  };

  /* Each frame, put the arrow on the edge toward the spot, or hide it. */
  view.onFrame = function () {
    let inset = ARROW_INSET, pilot = document.getElementById("pilot");
    if (state === ORDERS_SHOWN && pilot && !pilot.hidden && windowWidth() < NARROW) {
      inset = ARROW_INSET.slice();
      inset[2] = Math.max(inset[2], windowHeight() - pilot.getBoundingClientRect().top + ARROW_GAP);
    }
    const a = state === ORDERS_SHOWN ? view.courierArrow(inset) : null;
    if (!a) {
      if (!arrow.hidden) arrow.hidden = true;
      return;
    }
    arrow.hidden = false;
    arrow.style.transform = `translate(${Math.round(a.x)}px, ${Math.round(a.y)}px) rotate(${a.angle}rad)`;
  };

  function set(next) {
    state = next;
    if (state === ORDERS_HIDDEN) arrow.hidden = true;
    else view.startCourier();
  }
  return {
    show () { set(ORDERS_SHOWN); },
    hide () { set(ORDERS_HIDDEN); },
  };
}
