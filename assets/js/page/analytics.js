/*
 * Google Analytics: the page loads gtag's script (index.html), and this
 * queues its start for it, as Google's snippet does. main.js calls
 * startAnalytics() first.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { today } from "./browser.js";

export function startAnalytics() {
  const layer = window.dataLayer = window.dataLayer || [];
  window.gtag = function () { layer.push(arguments); };
  window.gtag("js", today());
}
