/*
 * News of the visit, as an OpenTTD news window (_nested_normal_news_widgets
 * in news_gui.cpp): a white panel that slides up above the status bar with
 * the date and a "Citizens celebrate" headline (STR_NEWS_FIRST_*_ARRIVAL)
 * about the visitor: the browser and OS from the user agent, the site the
 * visitor came from, and where they are. The place starts as the country
 * from the time zone (or the language's region), then becomes the city,
 * region and country that this site's /identify answers from the
 * visitor's IP address (aws_cloudfront_function.identify in
 * terraform/main.tf). Nothing goes to anyone else.
 *
 * The window is NEWS_HIDDEN or NEWS_SHOWN. It appears once, shortly after
 * the page loads; its close box hides it, and clicking the status bar's news
 * panel shows it again, like ShowLastNewsMessage(). main.js starts it
 * with attachNews().
 */
import { longDate } from "./date.js";
import { TIMEZONE_COUNTRY } from "./timezones.js";

var NEWS_HIDDEN = "hidden", NEWS_SHOWN = "shown";
var NEWS_DELAY = 1500;              // ms after load, once the map has faded in

/* User agent patterns, most specific first: Edge and Opera also say Chrome,
 * and Chrome also says Safari. */
var BROWSERS = [
  [/Edg(?:e|A|iOS)?\/(\d+)/, "Edge"],
  [/OPR\/(\d+)/, "Opera"],
  [/SamsungBrowser\/(\d+)/, "Samsung Internet"],
  [/(?:Firefox|FxiOS)\/(\d+)/, "Firefox"],
  [/(?:Chrome|CriOS)\/(\d+)/, "Chrome"],
  [/Version\/(\d+)[\d.]* (?:Mobile\/\S+ )?Safari\//, "Safari"],
];
var SYSTEMS = [
  [/iPhone|iPod/, "iOS"],
  [/iPad/, "iPadOS"],
  [/Android/, "Android"],
  [/CrOS/, "ChromeOS"],
  [/Windows/, "Windows"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/Linux/, "Linux"],
];

function match(table, ua) {
  for (var i = 0; i < table.length; i++) {
    var m = table[i][0].exec(ua);
    if (m) return { name: table[i][1], version: m[1] };
  }
  return null;
}

/* What the browser tells about this visit. */
function describeVisit() {
  var ua = navigator.userAgent || "";
  var browser = match(BROWSERS, ua), system = match(SYSTEMS, ua);
  /* iPads ask for desktop sites and say they are Macs; they have touch. */
  if (system && system.name === "macOS" && navigator.maxTouchPoints > 1) system = { name: "iPadOS" };
  var zone = "", country = null;
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) { /* old browser */ }
  var code = TIMEZONE_COUNTRY[zone];
  if (!code) {
    /* No time zone: fall back to the region in the language, e.g. en-GB. */
    var region = /-([A-Z]{2})\b/.exec(navigator.language || "");
    code = region ? region[1] : null;
  }
  country = countryName(code);
  var from = "";
  try { from = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, "") : ""; } catch (e) { /* bad URL */ }
  if (from === window.location.hostname) from = "";
  var now = new Date();
  return {
    place: country,
    browser: browser ? browser.name + " " + browser.version : null,
    system: system ? system.name : null,
    from: from,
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
  var parts = [where.city, where.region, countryName(where.country)];
  return parts.filter(function (part, i) { return part && part !== parts[i - 1]; }).join(", ");
}

/* Ask /identify where the visitor is, then call back with the place. */
function identify(done) {
  if (!window.fetch) return;
  window.fetch("/identify", { cache: "no-store" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (where) {
      var place = placeName(where);
      if (place) done(place);
    })
    .catch(function () { /* the time zone's country stays */ });
}

function headline(v) {
  var who = "Visitor from " + (v.place || "parts unknown");
  var how = v.browser ? " arrives by " + v.browser + (v.system ? " on " + v.system : "") : " arrives";
  return { celebrate: "Citizens celebrate . . .", line: who + how + (v.from ? " via " + v.from : "") + "!" };
}

/* Fill in the news window and slide it up once the page is in view. */
export function attachNews() {
  var win = document.getElementById("news");
  if (!win) return;
  var visit = describeVisit();
  function fill() {
    var text = headline(visit);
    win.querySelector(".news-date").textContent = visit.date;
    win.querySelector(".news-celebrate").textContent = text.celebrate;
    win.querySelector(".news-line").textContent = text.line;
  }
  fill();
  identify(function (place) {
    visit.place = place;
    fill();
  });

  var state = NEWS_HIDDEN;
  function set(next) {
    if (next === state) return;
    state = next;
    win.hidden = state === NEWS_HIDDEN;
  }
  win.querySelector(".closebox").addEventListener("click", function () { set(NEWS_HIDDEN); });
  var panel = document.getElementById("statusbar-news");
  if (panel) panel.addEventListener("click", function () { set(NEWS_SHOWN); });
  /* Slide up only while the tab is in front, so the visitor sees it. */
  function showWhenVisible() {
    if (document.hidden) {
      document.addEventListener("visibilitychange", showWhenVisible, { once: true });
      return;
    }
    window.setTimeout(function () {
      if (document.hidden) showWhenVisible();
      else set(NEWS_SHOWN);
    }, NEWS_DELAY);
  }
  showWhenVisible();
}
