/*
 * News of the visit, as an OpenTTD news window (_nested_normal_news_widgets
 * in news_gui.cpp): a white panel that slides up above the status bar with
 * the date and a "Citizens celebrate" headline (STR_NEWS_FIRST_*_ARRIVAL)
 * about the visitor: the browser and OS from the user agent, the site the
 * visitor came from, and where they are. The place is the city, region
 * and country that this site's /identify answers from the visitor's IP
 * address (aws_cloudfront_function.identify in terraform/main.tf); until
 * it answers, or if it cannot, the country of the language's region
 * (en-GB: United Kingdom). Nothing goes to anyone else.
 *
 * The window is NEWS_HIDDEN, NEWS_SHOWN or NEWS_LEAVING. It appears once,
 * shortly after the page loads, and NEWS_STAY later rolls back down
 * (NEWS_LEAVING, for NEWS_ROLL) unless the pointer is over it; its close
 * box hides it at once, and clicking the status bar's news panel shows it
 * again, like ShowLastNewsMessage(). main.js starts it
 * with attachNews(), whose show() brings later news, such as the cat
 * courier's orders (orders.js), in the same window.
 */
import { longDate } from "./date.js";

const NEWS_HIDDEN = "hidden", NEWS_SHOWN = "shown", NEWS_LEAVING = "leaving";
const NEWS_DELAY = 1500;              // ms after load, once the map has faded in
const NEWS_STAY = 10000;              // ms a news item stays up
const NEWS_ROLL = 500;                // ms of the roll down, as in main.css

/* User agent patterns, most specific first: Edge and Opera also say Chrome,
 * and Chrome also says Safari. */
const BROWSERS = [
  [/Edg(?:e|A|iOS)?\/(\d+)/, "Edge"],
  [/OPR\/(\d+)/, "Opera"],
  [/SamsungBrowser\/(\d+)/, "Samsung Internet"],
  [/(?:Firefox|FxiOS)\/(\d+)/, "Firefox"],
  [/(?:Chrome|CriOS)\/(\d+)/, "Chrome"],
  [/Version\/(\d+)[\d.]* (?:Mobile\/\S+ )?Safari\//, "Safari"],
];
const SYSTEMS = [
  [/iPhone|iPod/, "iOS"],
  [/iPad/, "iPadOS"],
  [/Android/, "Android"],
  [/CrOS/, "ChromeOS"],
  [/Windows/, "Windows"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/Linux/, "Linux"],
];

function match(table, ua) {
  for (const [pattern, name] of table) {
    const m = pattern.exec(ua);
    if (m) return { name, version: m[1] };
  }
  return null;
}

/* What the browser tells about this visit. */
function describeVisit() {
  const ua = navigator.userAgent || "";
  let browser = match(BROWSERS, ua), system = match(SYSTEMS, ua);
  /* iPads ask for desktop sites and say they are Macs; they have touch. */
  if (system && system.name === "macOS" && navigator.maxTouchPoints > 1) system = { name: "iPadOS" };
  const region = /-([A-Z]{2})\b/.exec(navigator.language || "");
  let from = "";
  try { from = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, "") : ""; } catch (e) { /* bad URL */ }
  if (from === window.location.hostname) from = "";
  const now = new Date();
  return {
    place: countryName(region ? region[1] : null),
    browser: browser ? `${browser.name} ${browser.version}` : null,
    system: system ? system.name : null,
    from,
    date: longDate(now),
  };
}

function countryName(code) {
  if (!code) return null;
  try { return new Intl.DisplayNames(["en"], { type: "region" }).of(code); } catch (e) { return code; }
}

/* The place in an /identify answer, e.g. "London, England, United
 * Kingdom", leaving out what is unknown or repeats the name before it
 * ("Singapore, Singapore"); null when the country is unknown. */
function placeName(where) {
  if (!where || !where.country) return null;
  const parts = [where.city, where.region, countryName(where.country)];
  return parts.filter((part, i) => part && part !== parts[i - 1]).join(", ");
}

/* Ask /identify where the visitor is, then call back with the place. */
function identify(done) {
  if (!window.fetch) return;
  window.fetch("/identify", { cache: "no-store" })
    .then((r) => r.ok ? r.json() : null)
    .then((where) => {
      const place = placeName(where);
      if (place) done(place);
    })
    .catch(() => { /* the language's country stays */ });
}

function headline(v) {
  const who = `Visitor from ${v.place || "parts unknown"}`;
  const how = v.browser ? ` arrives by ${v.browser}${v.system ? ` on ${v.system}` : ""}` : " arrives";
  return { celebrate: "Citizens celebrate . . .", line: `${who + how + (v.from ? ` via ${v.from}` : "")}!` };
}

/* Fill in the news window and slide it up once the page is in view. */
/* kept: what the last page kept (keep.js); after a new map, the
 * visitor's news, seen already, is not shown again. */
export function attachNews(kept) {
  const win = document.getElementById("news");
  if (!win) return;
  let visit = describeVisit(), later = false;
  function fill() {
    if (later) return;
    const text = headline(visit);
    win.querySelector(".news-date").textContent = visit.date;
    win.querySelector(".news-celebrate").textContent = text.celebrate;
    win.querySelector(".news-line").textContent = text.line;
  }
  fill();
  identify((place) => {
    visit.place = place;
    fill();
  });

  let state = NEWS_HIDDEN, timer = null, hovered = false;
  function set(next) {
    window.clearTimeout(timer);
    timer = null;
    if (next === NEWS_SHOWN) stay();
    if (next === NEWS_LEAVING) timer = window.setTimeout(() => { set(NEWS_HIDDEN); }, NEWS_ROLL);
    if (next === state) return;
    state = next;
    win.hidden = state === NEWS_HIDDEN;
    win.classList.toggle("leaving", state === NEWS_LEAVING);
  }
  /* Roll down NEWS_STAY from now, or once the pointer leaves the window. */
  function stay() {
    window.clearTimeout(timer);
    timer = hovered ? null : window.setTimeout(() => { set(NEWS_LEAVING); }, NEWS_STAY);
  }
  win.addEventListener("pointerenter", () => {
    hovered = true;
    if (state === NEWS_SHOWN) stay();
  });
  win.addEventListener("pointerleave", () => {
    hovered = false;
    if (state === NEWS_SHOWN) stay();
  });
  win.querySelector(".closebox").addEventListener("click", () => { set(NEWS_HIDDEN); });
  const panel = document.getElementById("statusbar-news");
  if (panel) panel.addEventListener("click", () => { set(NEWS_SHOWN); });
  /* Slide up only while the tab is in front, so the visitor sees it. */
  function showWhenVisible() {
    if (document.hidden) {
      document.addEventListener("visibilitychange", showWhenVisible, { once: true });
      return;
    }
    window.setTimeout(() => {
      if (document.hidden) showWhenVisible();
      else set(NEWS_SHOWN);
    }, NEWS_DELAY);
  }
  if (!kept) showWhenVisible();
  return {
    show (head, line) {
      later = true;
      win.querySelector(".news-date").textContent = longDate(new Date());
      win.querySelector(".news-celebrate").textContent = head;
      win.querySelector(".news-line").textContent = line;
      set(NEWS_SHOWN);
    },
  };
}
