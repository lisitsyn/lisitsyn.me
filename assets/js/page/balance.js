/*
 * The money earned delivering the cat (extras/courier.js), kept over
 * visits in a first-party cookie, BALANCE_COOKIE, for BALANCE_DAYS days
 * from the last delivery (the most browsers keep a cookie), on this site
 * only. Without cookies, it starts at 0 each visit, as before.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
var BALANCE_COOKIE = "earned", BALANCE_DAYS = 400;

/* The balance in cookie string `cookies` (document.cookie's form), or 0. */
export function readBalance(cookies) {
  var m = new RegExp("(?:^|;\\s*)" + BALANCE_COOKIE + "=(\\d{1,15})(?:;|$)").exec(cookies || "");
  return m ? parseInt(m[1], 10) : 0;
}

/* The cookie that keeps balance n, for document.cookie; Secure over HTTPS. */
export function balanceCookie(n, secure) {
  return BALANCE_COOKIE + "=" + Math.max(0, Math.floor(n)) + "; Max-Age=" + BALANCE_DAYS * 86400 + "; Path=/; SameSite=Lax" + (secure ? "; Secure" : "");
}

/* The balance kept, or 0 where cookies cannot be read. */
export function loadBalance() {
  try { return readBalance(document.cookie); } catch (e) { return 0; }
}

/* Keep balance n, where cookies can be written. */
export function saveBalance(n) {
  try { document.cookie = balanceCookie(n, window.location.protocol === "https:"); } catch (e) { /* not kept */ }
}
