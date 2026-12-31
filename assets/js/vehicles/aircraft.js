/*
 * Aircraft arriving now and then, above the clouds, leaving contrails,
 * then down through a holding stack onto the airport, where they land and taxi into
 * its hangar, or take off again and climb out to leave contrails of
 * their own.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { CLOUD_MIDDLE, MAX_CONES, MAX_TRAILS, TRAIL_LIFE } from "../render/shaders/clouds.js";
import { MAX_HEIGHT_LEVEL, directionOf } from "../world/map.js";
import { doorFrom, onHangar, touchesWalls } from "./hangar.js";
import { NAV_GREEN, blinkOn, lightSprite, onPose } from "./lights.js";
import { SHADOW, WINDOWS, easeTurn, endOf, partOf, pixelOf, poseOf, poseSprite, seat, steepness, turnBetween, turnOf, turnOfDir } from "./poses.js";
import { castBy, shadowOf } from "./shadows.js";
import { steerAfter } from "./taxiing.js";
import { canvasOf, picturedPose } from "../render/posepictures.js";
import { FLAG_CONTRAILS, MODE_NIGHT, NIGHT_VEIL, SHOW_AIRCRAFT, SHOW_CALLS, isOn } from "../page/settings.js";
import { TEXT_HEIGHT, TEXT_RISE } from "../extras/money.js";
import { pixelRatio } from "../page/browser.js";
import { hdrWanted, onHdrChange } from "../render/hdr.js";
import { hdrChart } from "../render/hdrchart.js";
import { gpuPenOf, penOf } from "../render/pen.js";
import { camera, groundUnder, nearness, screenOf, seenDir, seenTurn } from "../world/camera.js";
import { wrap } from "../world/wrap.js";
import { clamp, smoothstep } from "../world/clamp.js";

export const aircraftMethods = {};

/* Temperate aircraft introduced in the 1980s (src/table/engines.h): YAe46,
 * Dinger 100, Luckett LB-11 and Darwin 400/500 / Airtaxi A31/A32 sprites,
 * and two heavier: the Darwin 300 jumbo and the Yate Haugan supersonic.
 * Per aircraft, a 3D model (aircraftmodels.js), the OpenGFX views it is
 * modelled on for Direction N..NW as [w, h, xoffs, yoffs]. */
let AIRCRAFT_VIEWS = [
  [[40, 18, -20, -8], [36, 15, -18, -6], [42, 22, -21, -10], [36, 29, -18, -13], [40, 32, -20, -15], [36, 29, -18, -13], [42, 22, -21, -10], [36, 15, -18, -6]],
  [[38, 25, -19, -11], [43, 23, -21, -10], [55, 21, -27, -9], [43, 30, -21, -14], [38, 35, -19, -16], [43, 30, -21, -14], [55, 21, -27, -9], [43, 23, -21, -10]],
  [[54, 29, -27, -13], [51, 27, -25, -12], [61, 28, -30, -13], [51, 38, -25, -28], [54, 42, -27, -20], [51, 38, -25, -28], [61, 28, -30, -13], [51, 27, -25, -12]],
  [[66, 26, -33, -12], [57, 29, -28, -13], [65, 34, -32, -16], [57, 40, -28, -19], [66, 40, -33, -19], [57, 40, -28, -19], [65, 34, -34, -16], [57, 29, -28, -13]],
  [[66, 32, -33, -15], [60, 32, -30, -15], [68, 34, -34, -16], [58, 42, -29, -20], [64, 43, -32, -20], [58, 42, -29, -20], [68, 34, -34, -16], [60, 32, -30, -15]],
  [[36, 34, -18, -16], [52, 29, -26, -13], [74, 22, -37, -10], [53, 35, -26, -16], [36, 41, -18, -19], [53, 35, -26, -16], [74, 22, -37, -10], [52, 29, -26, -13]],
];
/* A few views sit off the others: the Luckett LB-11's SE and SW some 10
 * pixels higher, so it jumped across the screen as it turned onto or
 * along the runway. Each view is placed with its middle where the median
 * of its aircraft's views' middles is, so a turn turns it where it is, as
 * the ships are (SHIP_RISE in ships.js). */
AIRCRAFT_VIEWS = AIRCRAFT_VIEWS.map((views) => {
  function median(list) { const l = list.slice().sort((a, b) => a - b); return (l[3] + l[4]) / 2; }
  const mx = median(views.map((v) => v[2] + v[0] / 2)), my = median(views.map((v) => v[3] + v[1] / 2));
  return views.map((v) => [v[0], v[1], Math.round(mx - v[0] / 2), Math.round(my - v[1] / 2)]);
});
export const AIRCRAFT_VIEW_BOXES = AIRCRAFT_VIEWS;
const seatOf = seat("aircraft", 0, AIRCRAFT_VIEWS, true);
/* Each type's wingtips, the left one first. */
const WINGTIPS = AIRCRAFT_VIEWS.map((_, type) => [1, -1].map((side) => endOf("aircraft", type, [0, side, 0])));
/* As drawn, an aircraft turns to its heading at AIR_TURN radians a second
 * at most, on the ground as steerAfter() in taxiing.js has it. In the air
 * it banks BANK radians for each it turns a second, up to MOST_BANK. Its nose goes up as it climbs, PITCH times as
 * steeply, up to MOST_PITCH; as airliners do, it sinks with its nose hardly
 * off level, SINK_PITCH up, and raises it to FLARE_PITCH over the last
 * FLARE_HEIGHT world units to the runway. It takes up either LEAN_RATE of
 * the way a second. */
const AIR_TURN = 3, BANK = 0.7, MOST_BANK = 0.5, PITCH = 1.3, MOST_PITCH = 0.3, SINK_PITCH = 0.04, FLARE_PITCH = 0.13, FLARE_HEIGHT = 24, LEAN_RATE = 3;

/* aircraft.h: planes fly at least AIRCRAFT_MIN_FLYING_ALTITUDE above ground. */
const FLIGHT_ALTITUDE = 120 + MAX_HEIGHT_LEVEL * 8;
const FLIGHT_SPEED = 70;                    // world units per second
/* The Yate Haugan (SUPERSONIC, its type) cruises at SUPERSONIC_PACE times
 * FLIGHT_SPEED, up at FLIGHT_ALTITUDE: a departure speeds up to it once
 * on its way out, at ACCELERATION; an arrival comes in at it and slows
 * down at SUPERSONIC_SLOWING to FLIGHT_SPEED by where it joins the
 * stack. Breaking through to it, it shows a Mach cone for a
 * moment (machCone()). */
const SUPERSONIC = 5, SUPERSONIC_PACE = 2, SUPERSONIC_SLOWING = 20;
export function cruiseSpeed(type) { return type === SUPERSONIC ? SUPERSONIC_PACE * FLIGHT_SPEED : FLIGHT_SPEED; }
/* An arrival's speed `left` world units before it joins the stack,
 * slowing down evenly (v squared) to FLIGHT_SPEED there. */
function inboundSpeed(type, left) {
  return Math.min(cruiseSpeed(type), Math.sqrt(FLIGHT_SPEED * FLIGHT_SPEED + 2 * SUPERSONIC_SLOWING * Math.max(left, 0)));
}
export const FIRST_FLIGHT_DELAY = [1000, 3000];    // ms
export const FLIGHT_INTERVAL = [7000, 15000];      // ms

export function randomBetween(range) { return range[0] + Math.random() * (range[1] - range[0]); }

/* Contrails, drawn with the clouds (see MAX_TRAILS in render/shaders/clouds.js): each
 * aircraft leaves one from TRAIL_BACK behind its middle, from engines
 * TRAIL_SPREAD apart, by aircraft type, in world units, sinking
 * TRAIL_SINK world units a second. */
const TRAIL_BACK = [7, 8, 9, 10, 11, 13];
const TRAIL_SPREAD = [5, 6, 7, 8, 10, 4];
const TRAIL_SINK = 0.4;

/* Every flight is an arrival at the City Airport (airport.js), brought in as
 * Heathrow's are. It comes in at cruising height, straight and leaving a
 * contrail, along the airway (inboundStart()) to one of two holding stacks,
 * one on either side of the runway (STACK_NAMES): an oval, two half circles of radius TURN and two
 * legs HOLD_LEG long between them, flown round and round. There it starts
 * down to the lowest level free, STACK_STEP above the one below it, the
 * lowest STACK_LEVEL above the runway, and goes down a level as the one
 * below leaves. At the stack's fix the lowest is taken off it once it will
 * find the runway clear behind those ahead (likelyClear()), and vectored:
 * downwind, along the runway and away from it; round onto base, square
 * towards its extended centreline, the localiser; and round again to close on
 * that at INTERCEPT, which it joins FINAL out, so that several are strung out
 * along it. It keeps its level until it meets the glide path, GLIDE_FROM
 * out, comes down that at SLOPE world units per unit flown, rounds out over the
 * last FLARE units, and touches down at the runway's far end, TOUCHDOWN from
 * the airport's north corner, which is airport_movement.h
 * _airport_moving_data_city's 14; the runway runs towards -x. */
const TOUCHDOWN = [89, 87];
const TURN = 44, HOLD_LEG = 72, STACK_NAMES = ["PURRS", "NAPPY"];
const STACK_LEVEL = 112, STACK_STEP = 28;    // world units above the runway
/* At most STACK_MOST aircraft are in a stack or on their way to it, those on
 * the airway at least TRAIL_GAP world units behind one another; round it, one
 * within SPACING of the next ahead slows to SPACING_SPEED, and one goes
 * down, or up, only to two levels from any below, or above, within CLEAR_OF of it. One that
 * goes around comes back to it at MISSED_LEVEL, under the others. */
const STACK_MOST = 3, TRAIL_GAP = 300, SPACING = 130, SPACING_SPEED = 40, CLEAR_OF = 90, MISSED_LEVEL = 56;
const FINAL = 180, INTERCEPT = Math.PI / 6, CLOSING = 80, SLOPE = 0.8;
/* Where a stack's fix may be, from touchdown: how far out, and how far to the
 * side; the best first. */
const FIXES = [170, 200, 230, 260, 290, 320, 350].flatMap((aside) => [20, 60, -20, 100, -60, 140, -100, -140].map((out) => [out, aside]));
const FLARE = 48;
/* Where on final the glide down from STACK_LEVEL starts, out from touchdown, and its name on the chart. */
const GLIDE_FROM = STACK_LEVEL / SLOPE + FLARE / 2, GLIDE_NAME = "MEOWS";
/* Flying: world units per second round the stack and until SLOWING from
 * touchdown, over the runway's end, and on average between; how fast it
 * changes speed (per second), how fast it turns to go back to its stack
 * (radians a second), and how fast it comes down (world units a second). */
const STACK_SPEED = 52, TOUCHDOWN_SPEED = 40, FINAL_SPEED = 46, SLOWING = 180;
const ACCELERATION = 10;
const TURN_RATE = 2.0;
const DESCENT_RATE = 45;
/* An aircraft on final within DECISION of touchdown while another will
 * still be on the runway (on its row of tiles, RUNWAY_ROW world units from
 * the airport's north corner) goes around: it climbs back up at
 * CLIMB_RATE world units a second, straight ahead to MISSED past the
 * airport's far end, and flies back to a stack. */
const DECISION = 40;
const RUNWAY_ROW = 80;
const MISSED = 48;
const CLIMB_RATE = 20;
/* What air traffic control tells an arrival, under its CALLSIGN and a
 * number from CALLSIGN_NUMBERS, rises above it in grey like the money
 * text (money.js), as controllers say it: the stack and its level as it
 * sets off; to hold there, and at what level, if it goes round; to leave it,
 * and on what heading; to turn for GLIDE_NAME, cleared for the ILS
 * approach; to land, with the wind; a go-around; and where to turn off the
 * runway and taxi to. Levels are in feet: STACK_LEVEL is FEET_STACK, each FEET_STEP world
 * units FEET_STEP_FEET more. Downwind is
 * heading DOWNWIND. The runway is RUNWAY: it lands towards -x,
 * north-east on screen, as OpenTTD's north is up, heading 045. The wind
 * blows from WIND_FROM degrees at WIND_KNOTS, tens of degrees and knots
 * picked per call, down the runway, as it would be for landing on it. A
 * call waits until the aircraft is on screen: the first while it flies in,
 * the others CALL_WAIT seconds, then they lapse.
 * It starts CALL_RISE world units above the aircraft, which must be
 * CALL_MARGIN sprite pixels in from the screen's sides, and the text's
 * height and rise in from its top, so all of it is seen. */
const CALLSIGN = "OTD", CALLSIGN_NUMBERS = [10, 99];
const TEXT_ATC = "#a8a8a8";
const CALL_WAIT = 2, CALL_RISE = 10, CALL_MARGIN = 80;
const FEET_STACK = 7000, FEET_STEP = STACK_STEP, FEET_STEP_FEET = 1000;
const RUNWAY = "05", DOWNWIND = "230", WIND_FROM = [2, 8], WIND_KNOTS = [3, 14];
/* At most this many aircraft are in the air for the airport at once. */
const MAX_ARRIVALS = 6;
/* After touchdown, along _airport_moving_data_city: brake to EXIT_SPEED
 * towards the runway's near end (15) and, without stopping, as an
 * airliner rolls off a runway, turn off it in a curve (15a, 15b, each
 * leg a Direction step round, so it never rolls sideways), 15b just off
 * the runway, so one held there for the way on waits clear of it, onto
 * the way to the crossing (17), then on to the airport's centre (7), a free
 * terminal's stand (GATE_PATHS), and by the taxiway (6) to outside the
 * hangar (1) and into it (0), where the aircraft goes, each as [x, y,
 * world units per second there, its position's number] from the
 * airport's north corner. It waits STOP_TIME seconds wherever it stops,
 * and rolls off again from CREEP world units per second. On the ground
 * it turns a Direction step every TURN_TIME seconds. */
const EXIT_SPEED = 12;
const LANDING_PATH = [[30, 87, EXIT_SPEED, 15], [27, 84, EXIT_SPEED, "15a"], [27, 80, EXIT_SPEED, "15b"], [36, 71, 16, 17], [44, 63, 16, 7], [80, 27, 16, 6], [85, 22, 16, 1], [85, 3, 8, 0]];
/* From the centre (7) to each terminal's stand and away again, as
 * _airport_fta_city goes: terminal 1 (2) and straight back to beside the centre;
 * terminal 2 (3) by the taxiway (6) and straight on to the hangar's way in; then on along LANDING_PATH from
 * position `rejoin`. Each way in turns a corner of its own ("2a", "3a")
 * where OpenTTD's goes straight, so every stretch is on one of the eight
 * Directions. Terminal 3 (4), in the airport's north corner behind
 * terminal 2's taxiway, is left unused: too far out of the way. At its stand an aircraft stops, turns to face the terminal
 * (Direction SW or SE, as there), and stands for GATE_TIME seconds. One
 * aircraft to a terminal: it holds it until it rejoins, so no two
 * aircraft ever meet head on, on a way in and out of a terminal. */
const TAXI_SPEED = 16, CORNER_SPEED = 9, SW = 5, SE = 3;
const GATE_PATHS = [
  { to: [[44, 59, "2a"]], stand: [26, 41, SW, 2], away: [[46, 61, 7]], rejoin: 6 },
  { to: [[80, 27, 6], [75, 22, "3a"]], stand: [56, 22, SE, 3], away: [[75, 22, "3a"]], rejoin: 1 },
];
/* The hangar (0) takes any number of aircraft; every other position one
 * at a time: an aircraft goes on to the next only once no other is at it
 * or on its way there, as OpenTTD's airport blocks keep them apart, and
 * brakes to a stop before one it cannot go on from. Positions too close
 * together for two aircraft share a block (BLOCK): the crossing (17) and
 * terminal 1's corner (2a) the centre's, and outside the hangar (1) and
 * terminal 2's corner (3a) the taxiway's (6). */
const HANGAR = 0, CENTRE = 7, BLOCK = { 17: 7, "2a": 7, 1: 6, "3a": 6 };
/* An aircraft keeps the position it leaves until CLEAR world units from
 * it. A stretch longer than HOLD_SHORT_AFTER gets a position of its own
 * HOLD_SHORT before its end, where an aircraft waits to go on, so it
 * does not keep the end for the whole way there. */
const CLEAR = 16, HOLD_SHORT_AFTER = 40, HOLD_SHORT = 20;
/* A landing aircraft that rolls up to a position it cannot take yet,
 * the runway's end still held by the one before it turning off, brakes
 * to a stop BRAKE_SHORT before it, clear of that one's way off. */
const BRAKE_SHORT = 32;
function blockOf(node) { return node in BLOCK ? BLOCK[node] : node; }
const GATE_TIME = [8, 14];
const HANGAR_TILE = [5, 0];
const TURN_TIME = 0.5, ROLLED_STEPS = 2;
/* At the runway's start a departure stands LINE_UP_TIME, turning round as
 * it is drawn (taxiing.js). */
const STOP_TIME = 0.6, LINE_UP_TIME = 2.4, CREEP = 0.5;
/* Departures: DEPART_SHARE of the aircraft that stand at terminal 1
 * (DEPART_GATE) take off again rather than go to the hangar; not from
 * terminal 2, whose way out to the centre is the hangar's way in, so they
 * would meet head on. From the stand they taxi to takeoff as
 * _airport_fta_city has them, by the airport's centre (7) to the holding
 * point (8), where they wait until cleared (takeoffClear()), onto the
 * runway (9) and to its start (10), where they turn to face down it: as
 * DEPART_PATH, [x, y, its position's number]. So that none is taxied
 * sideways, the way is one diagonal from terminal 1's stand to the
 * runway, then one stretch along it: the centre, holding point and the
 * way onto the runway sit on that diagonal, up to 4 world units from
 * OpenTTD's, and a short jog between two turns, which a plane turning a
 * Direction step every TURN_TIME would take crabwise, is gone. Then they
 * roll as position 11 does, speeding up TAKEOFF_ACCEL world units a
 * second a second, and lift off at LIFTOFF_SPEED. In the air they speed
 * up to FLIGHT_SPEED and climb CLIMB_OUT world units a second to
 * FLIGHT_ALTITUDE, straight on for DEPART_STRAIGHT, then turn onto their
 * way out, one of DEPART_HEADINGS, and are gone DEPART_GONE world units
 * from the airport. */
const DEPART_SHARE = 0.7, DEPART_GATE = 0;
const DEPART_PATH = [[44, 59, 7], [56, 71, 8], [70, 85, 9], [89, 85, 10]], TAKEOFF_END = [3, 85, 11];
const HOLDING_POINT = 8, LINE_UP = 9;
/* departLeft() reckons the taxi to the runway's start at DEPART_TAXI
 * world units a second, setting off from a standstill; arrivals and
 * departures keep DEPART_MARGIN seconds clear of each other. */
const DEPART_TAXI = 10, DEPART_MARGIN = 2;
const TAKEOFF_ACCEL = 12, LIFTOFF_SPEED = 40, CLIMB_OUT = 22, DEPART_STRAIGHT = 96, DEPART_GONE = 1600;
const DEPART_HEADINGS = [Math.PI, 3 * Math.PI / 4, -3 * Math.PI / 4, -Math.PI / 2];
/* So no two fly out alike: each departure goes straight on for
 * DEPART_STRAIGHT to DEPART_STRAIGHT_MAX before it turns. Its way out is
 * one of the eight headings, so it is drawn facing the
 * way it flies, not sliding sideways. */
const DEPART_STRAIGHT_MAX = 220;
/* --- Flights --------------------------------------------------------- */

aircraftMethods.attachAircraft = function () {
  /* Aircraft fly above the clouds, so they go on a canvas over the
   * clouds' (see waterMethods.attachWater()), which draws their
   * contrails; their shadows stay on the ground. */
  this.sky = document.createElement("canvas");
  this.sky.id = "sky";
  this.sky.setAttribute("aria-hidden", "true");
  const clouds = document.getElementById("clouds");
  this.canvas.parentNode.insertBefore(this.sky, (clouds || this.canvas).nextSibling);
};

/* The airport's north corner in world units, at its copy nearest the
 * camera, and its ground's height; null without one. */
aircraftMethods.airportCorner = function () {
  const site = this.world.airport;
  if (!site) return null;
  const c = this.nearCamera(site.x * 16, site.y * 16);
  return [c[0], c[1], site.level * 8];
};

/* Start an arrival, unless MAX_ARRIVALS are already in the air. It flies
 * in from off screen, at the copy of the airport nearest the camera, to the
 * stack nearer a random point near the screen's middle. With no airport on the map, no aircraft fly. */
aircraftMethods.launchAircraft = function () {
  const corner = this.airportCorner();
  if (!corner || this.aircraft.filter((a) => !a.route && a.phase !== "climb").length >= MAX_ARRIVALS) return;
  const z = Math.max(FLIGHT_ALTITUDE, corner[2] + STACK_LEVEL + STACK_STEP * (STACK_MOST + 1)) + Math.random() * 60;
  const halfW = this.canvas.width / this.scale / 2, halfH = this.canvas.height / this.scale / 2;
  const su = this.cu + (Math.random() - 0.5) * halfW, sv = this.cv + (Math.random() - 0.5) * halfH;
  /* What is under it at height z, at the airport's copy. */
  const [cx, cy] = groundUnder(su, sv, z);
  const geo = this.approachFor(corner);
  /* Back from that point until off screen: a world unit moves the
   * aircraft at least 2 screen pixels, past the screen's half diagonal
   * and the sprite's size, but no more than half round the map. */
  const reach = Math.min((Math.sqrt(halfW * halfW + halfH * halfH) / camera.zoom + 80) / 2, this.period() / 2);
  const start = byNearness(geo, cx, cy).map((stack) => inboundStart(stack, cx, reach)).find((s) => hasRoom(s[3], this.aircraft) && this.aircraft.every((a) => a.phase !== "inbound" || a.stack.name !== s[3].name || a.x - s[0] >= TRAIL_GAP));
  if (!start) return;
  const x = start[0], y = start[1], ux = Math.cos(start[2]), uy = Math.sin(start[2]);
  const type = Math.floor(Math.random() * AIRCRAFT_VIEWS.length), back = TRAIL_BACK[type];
  const a = newArrival(geo, type, x, y, z, start[3]);
  /* Where the engines are as the flight starts, when, and how they move:
   * on at its speed, until it slows (updateAircraft()). */
  const trail = a.trail = {
    type, seed: Math.random(), start: this.skyTime, end: null,
    x: x - ux * back, y: y - uy * back, z, vx: ux * a.v, vy: uy * a.v,
  };
  this.contrails.push(trail);
  a.blink = Math.random();
  a.callsign = CALLSIGN + Math.round(randomBetween(CALLSIGN_NUMBERS));
  say(a, `DIRECT ${a.stack.name}, DESCEND ${feet(STACK_LEVEL)}`);
  this.aircraft.push(a);
  this.updateMode();
};

/* A way flown, as pieces one after another, each { x, y, h, length, bend }:
 * from (x, y) at heading h, `length` on, turning `bend` radians a unit. It
 * starts at (x, y) heading h; each of `steps` is [length, turned], how far
 * it goes and how much it turns on the way. */
function wayOf(x, y, h, steps) {
  const pieces = steps.map(([length, turned]) => {
    const piece = { x, y, h, length, bend: turned / length };
    [x, y, h] = pieceAt(piece, length);
    return piece;
  });
  return { pieces, length: pieces.reduce((sum, piece) => sum + piece.length, 0) };
}
function pieceAt({ x, y, h, bend }, d) {
  const chord = bend ? 2 / bend * Math.sin(bend * d / 2) : d, along = h + bend * d / 2;
  return [x + Math.cos(along) * chord, y + Math.sin(along) * chord, h + bend * d];
}

/* The place `d` along `way`, as [x, y, heading]. */
export function placeOn({ pieces }, d) {
  let i = 0;
  while (i < pieces.length - 1 && d > pieces[i].length) d -= pieces[i++].length;
  return pieceAt(pieces[i], d);
}

/* The stack with its fix at (x, y), on `side` of the runway, +1 towards +y:
 * once round it from the fix, `round`, whose legs run along the runway, the
 * one to the fix away from it, and which turns away from the runway, `spin`
 * radians a radian; the middles of its half circles, `ends`, the fix's
 * first; and the way in from the fix to touchdown, `approach`. */
function stackAt(tx, ty, x, y, side) {
  const half = [Math.PI * TURN, side * Math.PI], round = wayOf(x, y, 0, [half, [HOLD_LEG, 0], half, [HOLD_LEG, 0]]);
  /* Back from where it joins the centreline; a turn of t takes TURN tan(t / 2) off each leg. */
  const off = (t) => TURN * Math.tan(t / 2), closing = Math.PI / 2 - INTERCEPT, aside = Math.abs(y - ty);
  const cornerOut = FINAL + CLOSING * Math.cos(INTERCEPT), cornerAside = CLOSING * Math.sin(INTERCEPT), turn = (t) => [TURN * t, -side * t];
  const approach = wayOf(x, y, 0, [
    [tx + cornerOut - x - off(Math.PI / 2), 0], turn(Math.PI / 2),
    [aside - cornerAside - off(Math.PI / 2) - off(closing), 0], turn(closing),
    [CLOSING - off(closing) - off(INTERCEPT), 0], turn(INTERCEPT), [FINAL - off(INTERCEPT), 0],
  ]);
  /* Its two turns onto the centreline, how far from touchdown each starts. */
  const lengths = approach.pieces.map((piece) => piece.length), last = (n) => lengths.slice(-n).reduce((sum, length) => sum + length, 0);
  return { spin: side, round, ends: [[x, y + side * TURN], [x - HOLD_LEG, y + side * TURN]], approach, name: STACK_NAMES[side > 0 ? 0 : 1], onLocaliser: last(4), onFinal: last(1) };
}

/* Where the approach lies for an airport with its north corner at
 * corner[0], corner[1] and its ground at corner[2]: touchdown (tx, ty), and
 * the stacks (stackAt()), each at the first of FIXES with the least of
 * `world`, if given, built under it. */
export function approachGeometry(corner, world) {
  const tx = corner[0] + TOUCHDOWN[0], ty = corner[1] + TOUCHDOWN[1];
  const stacks = [1, -1].map((side) => {
    let best = null, least = Infinity;
    for (const [out, aside] of FIXES) {
      const stack = stackAt(tx, ty, tx + out, ty + side * aside, side), built = world ? builtUnder(stack.round, world) : 0;
      if (built < least) [best, least] = [stack, built];
      if (!least) break;
    }
    return best;
  });
  return {
    ax: corner[0], ay: corner[1], ground: corner[2], tx, ty, stacks,
    hangar: [corner[0] + HANGAR_TILE[0] * 16, corner[1] + HANGAR_TILE[1] * 16],
  };
}

/* How many tiles of houses and of factories, power stations and refineries
 * the way `round` goes over or beside. */
function builtUnder(round, world) {
  const n = world.size - 1, tiles = new Set();
  for (let d = 0; d < round.length; d += 8) {
    const [x, y] = placeOn(round, d).map((v) => Math.floor(v / 16));
    for (let i = 0; i < 9; i++) tiles.add(wrap(x + i % 3 - 1, n) + wrap(y + Math.floor(i / 3) - 1, n) * world.size);
  }
  return [...tiles].filter((t) => world.house[t] >= 0 || world.factoryTile[t] >= 0).length;
}

/* The approach to the airport at `corner` (approachGeometry()), worked out
 * once for each place it is. */
aircraftMethods.approachFor = function (corner) {
  const key = corner.join(), held = this.approaches || (this.approaches = {});
  return held[key] || (held[key] = approachGeometry(corner, this.world));
};

/* The straight way from (x, y), outside `stack`, onto it, the way round it is
 * flown: how long it is, its heading, and how far round from the fix it joins
 * it. It touches one of the half circles, with the other on the same side. */
export function wayOnto({ spin, ends }, x, y) {
  const ways = ends.map(([cx, cy], i) => {
    const dx = x - cx, dy = y - cy, d = Math.max(Math.hypot(dx, dy), TURN), angle = Math.atan2(dy, dx) + spin * Math.acos(TURN / d), heading = angle + spin * Math.PI / 2;
    const other = ends[1 - i], beside = spin * (Math.cos(heading) * (other[1] - y) - Math.sin(heading) * (other[0] - x));
    /* The fix's half circle starts at the runway's side of it, the other across from there; just short of a whole
     * turn is its start, rounded. */
    const turned = wrap(spin * (angle + (i ? -1 : 1) * spin * Math.PI / 2), 2 * Math.PI);
    return { beside, left: Math.sqrt(d * d - TURN * TURN), heading, at: i * (Math.PI * TURN + HOLD_LEG) + (turned > 1.5 * Math.PI ? 0 : turned) * TURN };
  });
  return ways[0].beside >= ways[1].beside ? ways[0] : ways[1];
}

/* `geo`'s stacks, the nearest to (x, y) first. */
function byNearness(geo, x, y) {
  const far = ({ ends: [[cx, cy]] }) => Math.hypot(x - cx, y - cy);
  return geo.stacks.slice().sort((a, b) => far(a) - far(b));
}

/* Whether another of aircraft `all` may go to `stack` (STACK_MOST). */
function hasRoom(stack, all) {
  return all.filter((a) => !a.route && a.phase !== "climb" && a.phase !== "approach" && a.stack.name === stack.name).length < STACK_MOST;
}

/* Where an arrival starts, as [x, y, heading, stack], on the airway to
 * `stack`: it runs along the runway and away from it, straight
 * onto the stack's leg to its fix. It starts `reach` back from beside
 * `cx`, or from that leg if that is further on. */
export function inboundStart(stack, cx, reach) {
  const [x, y] = placeOn(stack.round, 0);
  return [Math.min(cx, x - HOLD_LEG) - reach, y, 0, stack];
}

/* An aircraft at (x, y, z) flying straight for `stack`, the nearer unless given. */
export function newArrival(geo, type, x, y, z, stack = byNearness(geo, x, y)[0]) {
  const { left, heading } = wayOnto(stack, x, y);
  return {
    type, x, y, z, v: inboundSpeed(type, left), heading, dir: directionOf(Math.cos(heading), Math.sin(heading)), turn: 0,
    geo, stack, ground: geo.ground, hangar: geo.hangar, phase: "inbound", trail: null,
  };
}

/* World units an aircraft d from touchdown glides above the runway. */
export function glideHeight(d) {
  return d >= FLARE ? SLOPE * (d - FLARE / 2) : SLOPE * d * d / (2 * FLARE);
}

function angleDiff(a, b) { return Math.atan2(Math.sin(a - b), Math.cos(a - b)); }
function headingOf(p, q) { return Math.atan2(q[1] - p[1], q[0] - p[0]); }

/* World units an aircraft on its approach has left to touchdown. */
export function toTouchdown(a) { return a.left ?? Math.max(a.x - a.geo.tx, 0); }

/* Whether departure b lets arrival a, `length` from touchdown, go in,
 * among all aircraft `all`: one waiting at the holding point goes in the
 * runway's next gap, so a touches down no sooner than the aircraft on
 * final and on the runway have left it (the slowest they land, then
 * RUNWAY_CLEAR; runwayLeft()) and b has lifted off after them
 * (departLeft()), with DEPART_MARGIN to spare; once b is on the runway,
 * no sooner than it has lifted off. */
function departureAllows(b, a, length, all) {
  if (!b.route || !b.ready) return true;
  let g = b.geo, wait = 0, onRunway = b.at === LINE_UP || b.next === LINE_UP || b.at === DEPART_PATH[2][2] || b.next === DEPART_PATH[2][2] || b.route[0].takeoff;
  if (!onRunway) {
    all.forEach((c) => {
      if (c === a || c === b) return;
      if (c.phase === "approach") wait = Math.max(wait, toTouchdown(c) / TOUCHDOWN_SPEED + RUNWAY_CLEAR);
      else if (c.route && !c.ready && c.y >= g.ay + RUNWAY_ROW) wait = Math.max(wait, runwayLeft(c, all));
    });
  }
  return length / FINAL_SPEED >= wait + departLeft(b) + DEPART_MARGIN;
}

/* Whether aircraft a, `length` from touchdown, will likely find the runway
 * clear if it goes in now: at FINAL_SPEED, it reaches DECISION out no sooner
 * than LIKELY_MARGIN after each aircraft ahead of it has left the runway: one
 * in the air landing at TOUCHDOWN_SPEED, the slowest it lands, then
 * RUNWAY_CLEAR on it, as a landing takes to roll off it; one on it already in
 * what it has left of that (runwayLeft()). And it does so for any still
 * behind it, from the other stack. */
const LIKELY_MARGIN = 1;
export function likelyClear(a, length, all) {
  const arrives = (length - DECISION) / FINAL_SPEED;
  return all.every((b) => {
    if (b === a) return true;
    if (b.departing && b.ready) return departureAllows(b, a, length, all);
    if (b.phase === "approach") {
      const far = toTouchdown(b), [first, second] = far <= length ? [far, length] : [length, far];
      return (second - DECISION) / FINAL_SPEED >= first / TOUCHDOWN_SPEED + RUNWAY_CLEAR + LIKELY_MARGIN;
    }
    return !(b.route && b.y >= a.geo.ay + RUNWAY_ROW) || arrives >= runwayLeft(b, all) + LIKELY_MARGIN;
  });
}

/* How long landed aircraft b, on the runway, has yet to stay on it,
 * among all aircraft `all`: along its route (offRunway()), waiting for
 * each position ahead to come free (freeIn()). Infinity if what it waits
 * for may take a while. */
export function runwayLeft(b, all) {
  /* Taking off, rather than still landing. */
  if (b.departing && b.ready) return departLeft(b);
  all = all || [];
  if (!b.route || !b.route.length) return 0;
  return (b.hold > 0 ? b.hold : 0) + offRunway(b.x, b.y, b.v, b.dir, b.route, b.geo.ay + RUNWAY_ROW, (q) => q.node === b.next || q.node === b.at ? 0 : freeIn(b, q.node, all));
}

/* How long an aircraft at (x, y), rolling at v facing Direction dir, takes
 * along `route` (flyLanding()) to where y is below `row`, off the runway:
 * each stretch's speed squared changing evenly to what its end asks
 * for, turning standing where it is more than ROLLED_STEPS off, and
 * standing where it stops; plus wait(q) before going on to each point q. */
function offRunway(x, y, v, dir, route, row, wait) {
  let t = 0;
  for (let i = 0; i < route.length && y >= row; i++) {
    const q = route[i], len = Math.hypot(q.x - x, q.y - y), d = len > 0 ? directionOf(q.x - x, q.y - y) : dir;
    t += wait(q);
    if (dirSteps(dir, d) > ROLLED_STEPS) {
      t += dirSteps(dir, d) * TURN_TIME;
      v = 0;
    }
    let to = Math.max(q.v, CREEP), time = 2 * len / Math.max(v + to, CREEP);
    /* Off the runway part of the way along. */
    if (q.y < row) time *= (y - row) / (y - q.y);
    t += time;
    if (q.v === 0 && q.y >= row) t += q.hold || STOP_TIME;
    x = q.x;
    y = q.y;
    v = q.v;
    dir = d;
  }
  return t;
}

/* How long a landing is on the runway after touching down, at
 * TOUCHDOWN_SPEED, with nothing in its way. */
const RUNWAY_CLEAR = offRunway(TOUCHDOWN[0], TOUCHDOWN[1], TOUCHDOWN_SPEED, directionOf(-1, 0), LANDING_PATH.map((p) => ({ x: p[0], y: p[1], v: p[2] })), RUNWAY_ROW, () => 0);

/* How long until position `node` is free for aircraft b (nodeFree()):
 * until each other aircraft holding its block has passed on through it
 * and CLEAR beyond, at EST_TAXI world units a second, stopping where it
 * stops; Infinity if one stands waiting itself. */
const EST_TAXI = 12;
function freeIn(b, node, all) {
  if (nodeFree(b, node, all)) return 0;
  let k = blockOf(node), most = 0;
  all.forEach((h) => {
    if (h === b || !h.route || !h.route.length) return;
    const into = [h.at, h.next].some((n) => n !== null && n !== undefined && blockOf(n) === k);
    const gone = h.left ? Math.hypot(h.x - h.left.x, h.y - h.left.y) : Infinity;
    if (!into && !(h.left && blockOf(h.left.node) === k && gone < CLEAR)) return;
    if (!into) {
      most = Math.max(most, (CLEAR - gone) / EST_TAXI);
      return;
    }
    if (h.v === 0 && !(h.hold > 0) && h.next === null) {
      most = Infinity;
      return;
    }
    let t = h.hold > 0 ? h.hold : 0, x = h.x, y = h.y;
    for (let i = 0; i < h.route.length; i++) {
      const q = h.route[i], d = Math.hypot(q.x - x, q.y - y);
      if (blockOf(q.node) !== k) {
        t += Math.min(d, CLEAR) / EST_TAXI;
        break;
      }
      t += d / EST_TAXI + (q.v === 0 ? (q.hold || STOP_TIME) : 0);
      x = q.x;
      y = q.y;
    }
    most = Math.max(most, t);
  });
  return most;
}

/* Turn aircraft a towards heading h, at most TURN_RATE * dt. */
function turnTowards(a, h, dt) {
  const d = angleDiff(h, a.heading), max = TURN_RATE * dt;
  a.heading += clamp(d, -max, max);
}

/* Have air traffic control tell aircraft a `text`, after its callsign. */
function say(a, text) {
  a.call = { text: (a.callsign ? `${a.callsign} ` : "") + text, age: 0 };
}

/* Whether aircraft a, on final, must go around: another will still be
 * on the runway (runwayLeft()) when a touches down. Should it be on it
 * longer after all, a brakes short of it and waits (flyLanding()). */
function mustGoAround(a, all) {
  const g = a.geo, arrives = Math.max(a.x - g.tx, 0) / Math.max(a.v, TOUCHDOWN_SPEED);
  return all.some((b) => {
    if (b === a || !b.route || b.y < g.ay + RUNWAY_ROW) return false;
    return runwayLeft(b, all) > arrives;
  });
}

/* Level `level` (world units above the runway) in feet, as a call says it. */
function feet(level) {
  return FEET_STACK + Math.round((level - STACK_LEVEL) / FEET_STEP) * FEET_STEP_FEET;
}

/* Fly aircraft a to its stack for dt seconds; if it went around, once it is
 * past the airport. */
let queued = 0;
function flyToStack(a, dt) {
  const step = a.v * dt, way = wayOnto(a.stack, a.x, a.y);
  if (a.phase === "goaround" && a.x <= a.geo.ax - MISSED) turnTowards(a, way.heading, dt);
  if (step < way.left) {
    a.x += Math.cos(a.heading) * step;
    a.y += Math.sin(a.heading) * step;
    return;
  }
  a.phase = "stack";
  a.place = ++queued;
  a.level ??= STACK_LEVEL;
  a.round = wrap(way.at + step - way.left, a.stack.round.length);
  [a.x, a.y, a.heading] = placeOn(a.stack.round, a.round);
}

/* Fly aircraft a round its stack for dt seconds, among all aircraft `all`,
 * and off it at the fix if it may land. */
function flyStack(a, dt, all) {
  const { round, approach, name } = a.stack, others = all.filter((b) => b !== a && b.phase === "stack" && b.stack.name === name), below = others.filter((b) => b.place < a.place).length;
  a.level = STACK_LEVEL + STACK_STEP * below;
  const now = a.z - a.ground, way = Math.sign(a.level - now);
  for (const b of all) {
    if (b === a || (b.phase !== "stack" && b.phase !== "approach") || (b.z - a.z) * way <= 0 || Math.hypot(b.x - a.x, b.y - a.y) >= CLEAR_OF) continue;
    /* As far as two levels short of it, but not back. */
    const upTo = b.z - a.ground - way * 2 * STACK_STEP;
    a.level = way > 0 ? Math.max(now, Math.min(a.level, upTo)) : Math.min(now, Math.max(a.level, upTo));
  }
  a.close = others.some((b) => wrap(b.round - a.round, round.length) < SPACING);
  a.round += a.v * dt;
  if (a.round >= round.length) {
    a.round -= round.length;
    if (!below && a.z < a.ground + STACK_LEVEL + STACK_STEP / 2 && likelyClear(a, approach.length, all)) {
      a.phase = "approach";
      a.left = approach.length - a.round;
      a.told = 0;
      [a.x, a.y, a.heading] = placeOn(approach, a.round);
      say(a, `LEAVE ${name} HEADING ${DOWNWIND}`);
      return;
    }
    if (!a.held) say(a, `HOLD AT ${name}, MAINTAIN ${feet(a.level)}`);
    a.held = true;
  }
  [a.x, a.y, a.heading] = placeOn(round, a.round);
}

/* Fly aircraft a in from its stack to touchdown for dt seconds, among all
 * aircraft `all`, or have it go around. */
function flyApproach(a, dt, all) {
  const { approach, spin, onLocaliser, onFinal } = a.stack;
  if (a.left <= DECISION && mustGoAround(a, all)) {
    a.phase = "goaround";
    a.level = MISSED_LEVEL;
    a.wind = null;
    a.held = false;
    a.left = undefined;
    const stacks = byNearness(a.geo, a.x, a.y);
    a.stack = stacks.find((stack) => hasRoom(stack, all.filter((b) => b !== a))) || stacks[0];
    say(a, `GO AROUND, CLIMB ${feet(MISSED_LEVEL)}`);
    return;
  }
  a.left = Math.max(a.left - a.v * dt, 0);
  [a.x, a.y, a.heading] = placeOn(approach, approach.length - a.left);
  if (a.told === 0 && a.left < onLocaliser) {
    a.told = 1;
    a.wind = pickWind();
    say(a, `TURN ${spin > 0 ? "RIGHT" : "LEFT"} DIRECT ${GLIDE_NAME}, CLEARED ILS ${RUNWAY}`);
  } else if (a.told === 1 && a.left < onFinal / 2) {
    a.told = 2;
    say(a, `RUNWAY ${RUNWAY} CLEARED TO LAND, WIND ${String(a.wind.from).padStart(3, "0")} ${a.wind.knots}`);
  }
}

/* Fly arriving aircraft a for dt seconds, among all aircraft `all`, up
 * to touchdown, then hand it to flyLanding() along landingRoute(). Returns
 * false once it is in the hangar. */
export function flyArrival(a, dt, all) {
  if (a.phase === "climb") return flyDeparture(a, dt);
  if (a.route) return flyLanding(a, dt, all);
  const g = a.geo;
  if (a.phase === "stack") flyStack(a, dt, all);
  else if (a.phase === "approach") flyApproach(a, dt, all);
  else flyToStack(a, dt);
  const along = toTouchdown(a);
  a.dir = directionOf(Math.cos(a.heading), Math.sin(a.heading));
  /* At its cruising speed and height until it is at the stack. */
  if (a.phase === "inbound") {
    a.v = inboundSpeed(a.type, wayOnto(a.stack, a.x, a.y).left);
    return true;
  }
  const speed = a.phase === "approach" ? TOUCHDOWN_SPEED + (STACK_SPEED - TOUCHDOWN_SPEED) * Math.min(along / SLOWING, 1) : a.phase === "stack" && a.close ? SPACING_SPEED : STACK_SPEED;
  a.v += clamp(speed - a.v, -ACCELERATION * dt, ACCELERATION * dt);
  const level = g.ground + (a.phase === "approach" ? Math.min(STACK_LEVEL, glideHeight(along)) : a.level);
  a.z = a.z > level ? Math.max(level, a.z - DESCENT_RATE * dt) : Math.min(level, a.z + CLIMB_RATE * dt);
  if (a.phase === "approach" && along <= 0) {
    /* Touchdown. */
    a.left = undefined;
    a.phase = "landed";
    a.x = g.tx;
    a.y = g.ty;
    a.z = g.ground;
    a.heading = Math.PI;
    const gate = freeGate(a, all);
    /* Whether it takes off again: as set (a.departs), else by chance. */
    a.departing = gate === DEPART_GATE && (a.departs !== undefined ? a.departs : Math.random() < DEPART_SHARE);
    a.route = landingRoute(g, gate, a.departing);
    /* It takes the runway's end as it rolls up, once free (flyLanding()). */
    a.at = null;
    a.next = null;
  }
  return true;
}

/* A terminal no other aircraft holds, picked at random, or null. */
function freeGate(a, all) {
  const free = GATE_PATHS.map((_, k) => k).filter((k) => (all || []).every((b) => b === a || b.gate !== k));
  if (!free.length) return null;
  a.gate = free[Math.floor(Math.random() * free.length)];
  return a.gate;
}

/* The way from touchdown into the hangar at airport geometry g, by
 * terminal `gate` (GATE_PATHS) or, with none free, straight there; as
 * points { x, y, v }, a stand's also { face, hold, gate }. */
export function landingRoute(g, gate, depart) {
  function at(p, v, node) { return { x: g.ax + p[0], y: g.ay + p[1], v, node }; }
  function taxi(p) { return at(p, TAXI_SPEED, p[2]); }
  const land = LANDING_PATH.map((p) => at(p, p[2], p[3]));
  function upTo(node) { return land.findIndex((q) => q.node === node); }
  if (gate === null || gate === undefined) return slowAtCorners(holdShort(land));
  const way = GATE_PATHS[gate], stand = at(way.stand, 0, way.stand[3]);
  stand.face = way.stand[2];
  stand.hold = randomBetween(GATE_TIME);
  let rest = land.slice(upTo(way.rejoin));
  let away = way.away;
  if (depart) {
    /* Straight from the stand, by the centre, to the runway's start. */
    away = [];
    rest = DEPART_PATH.map(taxi);
    const start = rest[rest.length - 1];
    start.v = 0;
    start.hold = LINE_UP_TIME;
    start.face = directionOf(-1, 0);
    rest[rest.length - 2].lineUp = true;
  }
  rest[0].release = true;
  /* Off the runway to the airport's centre (7), then to the stand. */
  const route = holdShort(land.slice(0, upTo(CENTRE) + 1).concat(way.to.map(taxi), [stand], away.map(taxi), rest));
  if (depart) {
    /* By the centre again, after the stand. */
    const after = route.indexOf(stand);
    route.forEach((q, i) => { if (i > after && q.node === CENTRE) q.thenFree = HOLDING_POINT; });
    route.push({ x: g.ax + TAKEOFF_END[0], y: g.ay + TAKEOFF_END[1], v: LIFTOFF_SPEED, node: TAKEOFF_END[2], takeoff: true });
  }
  return slowAtCorners(route);
}

/* `route`, slowed to CORNER_SPEED at its corners of 90 degrees and more. */
function slowAtCorners(route) {
  for (let i = 1; i < route.length - 1; i++) {
    const [a, b, c] = [route[i - 1], route[i], route[i + 1]];
    if ((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < 1e-6) b.v = Math.min(b.v, CORNER_SPEED);
  }
  return route;
}

/* route with a hold-short position (HOLD_SHORT_AFTER) in each long stretch. */
function holdShort(route) {
  const out = [route[0]];
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i], len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > HOLD_SHORT_AFTER) {
      const f = HOLD_SHORT / len;
      out.push({ x: b.x + (a.x - b.x) * f, y: b.y + (a.y - b.y) * f, v: TAXI_SPEED, node: `${a.node}>${b.node}` });
    }
    out.push(b);
  }
  return out;
}

/* Whether aircraft a may go on to position `node`, among all aircraft `all`. */
function nodeFree(a, node, all) {
  const k = blockOf(node);
  function holds(b, n) { return n !== null && n !== undefined && blockOf(n) === k; }
  return node === HANGAR || all.every((b) => {
    if (b === a || !b.route) return true;
    const leaving = b.left && holds(b, b.left.node) && Math.hypot(b.x - b.left.x, b.y - b.left.y) < CLEAR;
    return !holds(b, b.at) && !holds(b, b.next) && !leaving;
  });
}

/* Whether aircraft a may go on to route point p, among all aircraft
 * `all`: its position free; a departure onto the airport's centre only
 * with the holding point beyond free too (thenFree), so it never stands
 * there in the way off the runway; and onto the runway only when
 * cleared for takeoff. */
function mayEnter(a, p, all) {
  return nodeFree(a, p.node, all) && (p.thenFree === undefined || nodeFree(a, p.thenFree, all)) && (!p.lineUp || takeoffClear(a, all));
}

/* Whether departure a, at the holding point, may take the runway: no
 * other aircraft is on it, and every arrival on final
 * touches down no sooner than a has lifted off (departLeft()),
 * with DEPART_MARGIN to spare. */
export function takeoffClear(a, all) {
  const g = a.geo, need = departLeft(a) + DEPART_MARGIN;
  return all.every((b) => {
    if (b === a) return true;
    if (b.route && b.y >= g.ay + RUNWAY_ROW) return false;
    return b.phase !== "approach" || toTouchdown(b) / Math.max(b.v, TOUCHDOWN_SPEED) >= need;
  });
}

/* How long departure b has yet to take before it is off the runway: to
 * the runway's start, along its route at about DEPART_TAXI, turning and
 * standing LINE_UP_TIME there, and its roll; or what is left of its roll. */
export function departLeft(b) {
  const roll = function (v) { return Math.max(0, LIFTOFF_SPEED - v) / TAKEOFF_ACCEL; };
  if (!b.route || !b.route.length) return 0;
  const held = b.hold > 0 ? b.hold : 0;
  if (b.route[0].takeoff) return held + roll(b.v);
  let t = held, x = b.x, y = b.y;
  for (let i = 0; i < b.route.length && !b.route[i].takeoff; i++) {
    const q = b.route[i];
    t += Math.hypot(q.x - x, q.y - y) / DEPART_TAXI;
    x = q.x;
    y = q.y;
  }
  return t + LINE_UP_TIME + roll(0);
}

/* Departure a rolling down the runway for dt seconds, speeding up; off
 * the ground at LIFTOFF_SPEED, onto its climb out. */
function takeoffRoll(a, dt) {
  a.v = Math.min(LIFTOFF_SPEED, a.v + TAKEOFF_ACCEL * dt);
  a.x -= a.v * dt;
  a.dir = directionOf(-1, 0);
  if (a.v < LIFTOFF_SPEED) return;
  a.route = null;
  a.phase = "climb";
  a.heading = Math.PI;
  a.at = a.next = null;
  a.left = undefined;
  a.climbed = 0;
  a.straight = DEPART_STRAIGHT + Math.random() * (DEPART_STRAIGHT_MAX - DEPART_STRAIGHT);
  a.outbound = DEPART_HEADINGS[Math.floor(Math.random() * DEPART_HEADINGS.length)];
  say(a, "CONTACT DEPARTURE, GOOD DAY");
}

/* Departure a's contrail from `now`, as launchAircraft() makes one for an
 * arrival, once it is at FLIGHT_ALTITUDE, at its cruising speed and
 * turned onto its way out, so flying straight and level as a contrail
 * goes; else null. */
export function departureTrail(a, now) {
  if (a.z < FLIGHT_ALTITUDE || a.v < cruiseSpeed(a.type) || a.climbed <= (a.straight || DEPART_STRAIGHT) || Math.abs(angleDiff(a.outbound, a.heading)) > 1e-6) return null;
  const ux = Math.cos(a.heading), uy = Math.sin(a.heading), back = TRAIL_BACK[a.type];
  return { type: a.type, seed: Math.random(), start: now, end: null, x: a.x - ux * back, y: a.y - uy * back, z: a.z, vx: ux * a.v, vy: uy * a.v };
}

/* Departure a climbing out for dt seconds (DEPART_PATH); false once gone. */
function flyDeparture(a, dt) {
  /* Up and on its way out, at its cruising speed. */
  const out = a.z >= FLIGHT_ALTITUDE && a.climbed > (a.straight || DEPART_STRAIGHT) && Math.abs(angleDiff(a.outbound, a.heading)) < 1e-6;
  a.v = Math.min(out ? cruiseSpeed(a.type) : FLIGHT_SPEED, a.v + ACCELERATION * dt);
  a.climbed += a.v * dt;
  if (a.climbed > (a.straight || DEPART_STRAIGHT)) turnTowards(a, a.outbound, dt);
  a.x += Math.cos(a.heading) * a.v * dt;
  a.y += Math.sin(a.heading) * a.v * dt;
  a.z = Math.min(FLIGHT_ALTITUDE, a.z + CLIMB_OUT * dt);
  a.dir = directionOf(Math.cos(a.heading), Math.sin(a.heading));
  return Math.hypot(a.x - a.geo.ax, a.y - a.geo.ay) < DEPART_GONE;
}

/* Ground's call to landed aircraft a setting off from the runway's end
 * for route point p: the side it turns off to and where it taxis. */
function callVacate(a, p) {
  const side = angleDiff(headingOf([a.x, a.y], [p.x, p.y]), Math.PI) > 0 ? "LEFT" : "RIGHT";
  say(a, `VACATE ${side}, TAXI TO ${a.gate === null || a.gate === undefined ? "HANGAR" : `STAND ${a.gate + 1}`}`);
}

/* Move landed aircraft a by dt seconds along its route, its speed
 * changing evenly with distance (v squared, as under a steady push)
 * from where each stretch starts to what the stretch's end asks for,
 * but never below CREEP, so it gets there and gets going again; where
 * the end asks for 0 it stops and waits STOP_TIME, or at a stand its
 * hold, before turning. Returns false once it is in the hangar. */
export function flyLanding(a, dt, all) {
  let left = dt;
  all = all || [];
  while (left > 0 && a.route.length) {
    if (a.hold > 0) {
      const wait = Math.min(a.hold, left);
      /* At a stand, turning to face the terminal. */
      if (a.face !== undefined) steer(a, a.face, wait);
      a.hold -= wait;
      left -= wait;
      if (a.hold <= 0) a.face = undefined;
      continue;
    }
    const p = a.route[0], dx = p.x - a.x, dy = p.y - a.y, dist = Math.hypot(dx, dy);
    if (a.next !== p.node) {
      /* Wait for the way on to clear. */
      if (!mayEnter(a, p, all)) {
        if (p.lineUp && !a.toldToHold) {
          a.toldToHold = true;
          say(a, `HOLD SHORT RUNWAY ${RUNWAY}`);
        }
        /* Rolling, as after touchdown: brake to a stop BRAKE_SHORT of it,
         * facing the way, as below. */
        const room = dist - BRAKE_SHORT;
        if (dist > 0) face(a, directionOf(dx, dy));
        if (a.v > 0 && room > 0 && a.dir === directionOf(dx, dy)) {
          a.v = Math.max(0, a.v - a.v * a.v / (2 * room) * left);
          const roll = Math.min(a.v * left, room);
          a.x += dx / dist * roll;
          a.y += dy / dist * roll;
        } else a.v = 0;
        a.from = undefined;
        break;
      }
      a.next = p.node;
      /* Turning off the runway. */
      if (p.node === LANDING_PATH[1][3]) callVacate(a, p);
      /* At the holding point, it queues for the runway with the arrivals (cleared()). */
      if (p.node === HOLDING_POINT && a.departing) {
        a.ready = true;
        a.place = ++queued;
      }
      if (p.lineUp) say(a, `RUNWAY ${RUNWAY} CLEARED FOR TAKEOFF`);
      if (a.at !== null && a.at !== undefined) a.left = { node: a.at, x: a.x, y: a.y };
      a.at = null;
    }
    if (p.takeoff) {
      a.stood = false;
      takeoffRoll(a, left);
      break;
    }
    /* Brake to a stop there if it cannot go on from there. */
    const after = a.route[1], end = after && !mayEnter(a, after, all) ? 0 : p.v;
    if (end !== a.end) {
      a.end = end;
      if (a.from !== undefined) {
        a.from = a.v;
        a.len = dist;
      }
    }
    /* Facing too far off the way, or where it stopped: turn standing, so
     * it never rolls sideways, then set off from a standstill. */
    if (dist > 0 && !face(a, directionOf(dx, dy))) {
      steer(a, directionOf(dx, dy), left);
      a.v = 0;
      a.from = undefined;
      break;
    }
    if (dist > 0) a.stood = false;
    if (a.from === undefined) {
      a.from = a.v;
      a.len = dist;
    }
    const f = a.len > 0 ? dist / a.len : 0;
    const v = Math.max(CREEP, Math.sqrt(end * end + (a.from * a.from - end * end) * f));
    const move = v * left;
    if (move < dist) {
      a.x += dx / dist * move;
      a.y += dy / dist * move;
      a.v = v;
      steer(a, directionOf(dx, dy), left);
      break;
    }
    a.x = p.x;
    a.y = p.y;
    a.v = end;
    left -= dist / v;
    a.route.shift();
    a.from = undefined;
    a.end = undefined;
    a.at = p.node;
    a.next = null;
    /* Back on the way to the hangar: the terminal is free again. */
    if (p.release) a.gate = null;
    if (dist > 0) steer(a, directionOf(dx, dy), 0);
    if (p.v === 0) {
      a.hold = p.hold || STOP_TIME;
      a.stood = true;
    }
    if (p.face !== undefined) a.face = p.face;
  }
  /* Off the ground: climbing out. */
  if (!a.route) return true;
  a.z = a.ground;
  return a.route.length > 0;
}

/* How many Direction steps apart Directions a and b are. */
function dirSteps(a, b) {
  const d = (b - a + 8) % 8;
  return Math.min(d, 8 - d);
}

/* Whether a landed aircraft faces Direction `to`, turned onto it at once if
 * it was ROLLED_STEPS off at most, as at a corner of its way, where it turns
 * as it rolls on (taxiing.js), unless it stopped there. Every stretch of its
 * way is on one of the eight Directions (GATE_PATHS), so it never moves
 * sideways. */
function face(a, to) {
  if (!a.stood && dirSteps(a.dir, to) <= ROLLED_STEPS) {
    a.dir = to;
    a.turn = 0;
  }
  return a.dir === to;
}

/* Turn a landed aircraft towards Direction `to`, a step every TURN_TIME seconds. */
function steer(a, to, dt) {
  a.turn += dt;
  while (a.dir !== to && a.turn >= TURN_TIME) {
    a.turn -= TURN_TIME;
    a.dir = (a.dir + ((to - a.dir + 8) % 8 <= 4 ? 1 : 7)) % 8;
  }
  if (a.dir === to) a.turn = 0;
}

/* The turn aircraft a is to be drawn at: its heading in the air, its Direction on the ground. */
function turnOfPlane(a) {
  return a.route || a.heading === undefined ? turnOfDir(a.dir) : turnOf([Math.cos(a.heading), Math.sin(a.heading)]);
}

/* Turn, bank and pitch aircraft a as it is drawn, after it flew from
 * `from`, [x, y, z], for dt seconds. */
export function lean(a, from, dt) {
  if (dt <= 0) return;
  const before = a.facing ?? turnOfPlane(a), flown = Math.hypot(a.x - from[0], a.y - from[1]);
  if (!a.route) a.facing = easeTurn(before, turnOfPlane(a), AIR_TURN * dt);
  steerAfter(a, dt);
  const bank = a.route ? 0 : -BANK * turnBetween(before, a.facing) / dt, up = a.z - from[2];
  let pitch = 0;
  if (!a.route && up > 0 && flown) pitch = PITCH * steepness(up, flown);
  else if (!a.route && up < 0) pitch = a.z - a.ground < FLARE_HEIGHT ? FLARE_PITCH : SINK_PITCH;
  const share = 1 - Math.exp(-LEAN_RATE * dt);
  a.bank = (a.bank ?? 0) + (clamp(bank, -MOST_BANK, MOST_BANK) - (a.bank ?? 0)) * share;
  a.pitch = (a.pitch ?? 0) + (Math.min(MOST_PITCH, pitch) - (a.pitch ?? 0)) * share;
}

/* The wind an aircraft lands in, as the tower gives it (flyFinal()):
 * `knots` from the compass direction `from`, its gusts `seed` of their
 * own. */
export function pickWind() {
  return { from: Math.round(randomBetween(WIND_FROM)) * 10, knots: Math.round(randomBetween(WIND_KNOTS)), seed: Math.random() * 100 };
}

/* The knots of `wind` that come from the right of an aircraft of heading
 * `heading`, less than 0 from its left: the runway's heading, RUNWAY, is
 * towards -x, and the compass runs the other way round to the world's angles. */
function crosswind(wind, heading) {
  return wind.knots * Math.sin(wind.from * Math.PI / 180 - (RUNWAY * Math.PI / 18 + Math.PI - heading));
}

/* How the wind moves aircraft a, as it is drawn only, on its way in to
 * land: a.sway = { turn, roll, pitch, across, up }, radians and world
 * units, across being to its right. It holds its nose into a crosswind,
 * CRAB radians a knot, up to MOST_CRAB, and gusts rock it by up to
 * GUST_ROLL and GUST_PITCH and shift it by GUST_ACROSS and GUST_UP, less
 * in a light wind. That comes on over WIND_ONSET seconds, and goes over
 * the last SETTLE_HEIGHT world units down, where it lowers the wing on the
 * wind's side by up to SLIP radians a knot as it lines up with the runway:
 * it touches down straight and level. */
const CRAB = 0.02, MOST_CRAB = 0.18, SLIP = 0.012, GUST_ROLL = 0.11, GUST_PITCH = 0.03, GUST_ACROSS = 2.5, GUST_UP = 1.5, WIND_ONSET = 1.5, SETTLE_HEIGHT = 30;
export function buffet(a, dt) {
  const landing = a.phase === "approach" && !!a.wind;
  if (landing) a.felt = { wind: a.wind, share: a.felt?.share ?? 0, time: a.felt?.time ?? 0 };
  const felt = a.felt;
  if (!felt) return;
  felt.time += dt;
  felt.share = clamp(felt.share + (landing ? dt : -dt) / WIND_ONSET, 0, 1);
  const high = clamp((a.z - a.ground) / SETTLE_HEIGHT, 0, 1);
  if (!felt.share || !high) {
    a.sway = null;
    if (!landing) a.felt = null;
    return;
  }
  const { wind, time: t } = felt, cross = crosswind(wind, a.heading) * felt.share, k = wind.seed;
  const gust = high * felt.share * (0.3 + 0.7 * wind.knots / WIND_KNOTS[1]);
  /* -1 to 1, slowly and quickly by turns, never the same twice. */
  const blow = (speed, n) => (Math.sin(t * speed + k * n) + 0.5 * Math.sin(t * speed * 2.3 + k * n * 1.7)) / 1.5;
  a.sway = {
    turn: -clamp(CRAB * cross, -MOST_CRAB, MOST_CRAB) * high,
    roll: gust * GUST_ROLL * blow(2.7, 1) + SLIP * cross * 4 * high * (1 - high),
    pitch: gust * GUST_PITCH * blow(2.1, 2),
    across: gust * GUST_ACROSS * blow(1.5, 3),
    up: gust * GUST_UP * blow(1.9, 4),
  };
}

aircraftMethods.updateAircraft = function (dt) {
  const now = this.skyTime += dt, all = this.aircraft;
  this.aircraft = all.filter((a) => {
    const from = [a.x, a.y, a.z], on = flyArrival(a, dt, all);
    lean(a, from, dt);
    buffet(a, dt);
    noteBoom(a, now);
    if (a.route && !a.gone && atHangar(a) && (inHangar(a) || touchesWalls(placePlane(a, a.x, a.y, a.z).pose))) this.dissolve(a);
    /* The contrail stops where the descent starts, or the aircraft slows
     * down, so it never runs on ahead of it. */
    if (a.trail && a.trail.end === null && ((a.phase !== "inbound" && a.phase !== "climb") || a.v < Math.hypot(a.trail.vx, a.trail.vy) - 1e-6)) a.trail.end = now;
    /* A departure leaves one once up and on its way out, until it is gone. */
    if (a.phase === "climb") {
      if (!a.outTrail && (a.outTrail = departureTrail(a, now))) {
        a.trail = a.outTrail;
        this.contrails.push(a.trail);
      }
      if (!on && a.outTrail && a.outTrail.end === null) a.outTrail.end = now;
      if (!on) this.dissolve(a);
    }
    if (a.call) this.passCall(a, dt);
    return on;
  });
  /* A contrail goes once the last of it has faded. */
  this.contrails = this.contrails.filter((c) => c.end === null || now - c.end < TRAIL_LIFE);
  this.dissolves = (this.dissolves || []).filter((d) => {
    d.t += dt;
    return d.t < DISSOLVE_LIFE[1];
  });
};

/* Show aircraft a's call above it once it is on screen, or let it lapse (see CALL_WAIT). */
aircraftMethods.passCall = function (a, dt) {
  const c = a.call, s = this.scale;
  c.age += dt;
  const [u, feet] = screenOf(a.x, a.y, a.z), v = feet - CALL_RISE - TEXT_HEIGHT;
  const [px, py] = this.canvasPixel(u, v);
  const side = CALL_MARGIN * s, top = (TEXT_RISE + TEXT_HEIGHT) * s;
  if (isOn(SHOW_AIRCRAFT) && isOn(SHOW_CALLS) && px >= side && py >= top && px < this.canvas.width - side && py < this.canvas.height - side) {
    this.addTextAt([u, v], c.text, TEXT_ATC, -1);
    a.call = null;
  } else if (c.age > CALL_WAIT && a.phase !== "inbound") a.call = null;
};

/* The newest MAX_TRAILS contrails for the shaders, as { data, count }
 * (see MAX_TRAILS in render/shaders/clouds.js), at the copy of the map nearest the
 * camera; none while aircraft are hidden. */
aircraftMethods.contrailUniforms = function () {
  const now = this.skyTime, list = isOn(SHOW_AIRCRAFT) && isOn(FLAG_CONTRAILS) ? this.contrails.slice(-MAX_TRAILS) : [];
  const data = this.trailData || (this.trailData = new Float32Array(MAX_TRAILS * 12));
  list.forEach((c, i) => {
    const n = Math.hypot(c.vx, c.vy), t = now - c.start;
    /* Where the engines would be now; and how a part of the trail a
     * second older lies from there: back along the flight, and sunk. */
    let ex = c.x + c.vx * t, ey = c.y + c.vy * t;
    const vx = -c.vx, vy = -c.vy;
    const young = c.end === null ? 0 : now - c.end, old = Math.min(t, TRAIL_LIFE);
    const mid = (young + old) / 2, near = this.nearCamera(ex + vx * mid, ey + vy * mid);
    ex += near[0] - (ex + vx * mid);
    ey += near[1] - (ey + vy * mid);
    data.set([ex, ey, c.z, young, vx, vy, -TRAIL_SINK, old, -c.vy / n, c.vx / n, TRAIL_SPREAD[c.type] / 2, c.seed], i * 12);
  });
  return { data, count: list.length };
};

/* Aircraft a at world (x, y, z), as poseSprite() has it, or its shadow
 * (`part`), flat on the ground; null off screen. Placed to the
 * sprite pixel, or with `fine` to the canvas pixel: the planes are drawn
 * on a canvas of their own at its full resolution, and they fly fast
 * enough that whole sprite pixels make them judder on a sharp screen;
 * their shadows go on the ground's layer, a sprite pixel a pixel. The
 * wind moves both (buffet()), and on the ground it goes round corners in
 * curves of its own (a.off, steerAfter() in taxiing.js). */
aircraftMethods.aircraftSprite = function (a, x, y, z, fine, part) {
  const p = placePlane(a, x, y, z, part);
  return poseSprite(this, a, p.pose, p.off, p.x, p.y, p.z, 1, !fine);
};

/* The pose of aircraft a at world (x, y, z), or of its shadow (`part`),
 * and where: { pose, off, x, y, z }, as poseSprite() takes them. By the
 * hangar it knows where its door is, for what of it shows (hangar.js). */
export function placePlane(a, x, y, z, part) {
  const w = a.sway, shadow = part === SHADOW, turn = seenTurn((a.facing ?? turnOfPlane(a)) + (w ? w.turn : 0));
  const pose = poseOf("aircraft", a.type, turn, shadow ? { part } : { pitch: (a.pitch ?? 0) + (w ? w.pitch : 0), roll: (a.bank ?? 0) + (w ? w.roll : 0) });
  if (a.off) {
    x += a.off[0];
    y += a.off[1];
  }
  if (w) {
    x += Math.sin(a.heading) * w.across;
    y -= Math.cos(a.heading) * w.across;
    if (!shadow) z += w.up;
  }
  const off = seatOf(a.type, turn);
  if (!shadow && !camera.redrawn && atHangar(a)) {
    const [u, v] = screenOf(x - a.hangar[0], y - a.hangar[1]);
    pose.door = doorFrom(pose, u + off[0], v + off[1]);
  }
  return { pose, off, x, y, z };
}

/* The aircraft's shadows on the ground, as entries like vehicleSprites()'
 * in viewport.js (shadow: true, see drawSprites()), where the sun throws
 * them (shadowOf() in shadows.js). */
aircraftMethods.aircraftShadowSprites = function () {
  if (!isOn(SHOW_AIRCRAFT)) return [];
  const flying = this.aircraft.filter((a) => a.z > a.ground).map((a) => this.shadowSprite(a)).filter(Boolean);
  return flying.concat(this.dissolvePixels(true, true)).map((e) => ({ e, shadow: true }));
};

/* The shadow of aircraft a, in the air, as aircraftSprite() has it. */
aircraftMethods.shadowSprite = function (a) {
  const at = shadowOf(a.x, a.y, a.z, (x, y) => this.world.pixelZ(x, y));
  return castBy(this.aircraftSprite(a, at.x, at.y, at.z, false, SHADOW), at);
};

/* The aircraft in view above the clouds, as drawImage()'s arguments,
 * each with how sunlit it is (sunlit()) as `sunlit`. Hidden aircraft fly
 * on unseen, so they come back mid-flight. */
aircraftMethods.aircraftSprites = function () {
  if (!isOn(SHOW_AIRCRAFT)) return [];
  return this.aircraft.filter(aboveClouds).map((a) => {
    const e = this.aircraftSprite(a, a.x, a.y, a.z, true);
    if (e) e.sunlit = sunlit(a);
    return e;
  }).filter(Boolean);
};

/* How much of the sun's shine aircraft a has (AIRCRAFT_GLOW in
 * shaders/vehicles.js), 0 to 1: all of it at FLIGHT_ALTITUDE and above,
 * none down in the clouds, where it goes under them (aboveClouds()) and
 * is drawn as the vehicles on the ground are, fading smoothly between as
 * it comes down or climbs. */
export function sunlit(a) {
  return smoothstep(CLOUD_MIDDLE, FLIGHT_ALTITUDE, a.z);
}

function aboveClouds(a) { return a.z > CLOUD_MIDDLE; }

/* The aircraft, those vanishing up there (dissolve()) and, at night, their wingtip lights over the clouds, for
 * their canvas (drawAircraft(), or watergpu.js): the lights marked glow. */
aircraftMethods.skySprites = function () {
  return this.aircraftSprites().concat(isOn(SHOW_AIRCRAFT) ? this.dissolvePixels(true) : [], this.aircraftLights());
};

/* Whether aircraft a has its cabin lights on at night: off, as airlines
 * have them, from when it leaves the stack to land till it is off the runway, and
 * from when it lines up to take off till it is up at STACK_LEVEL. */
export function cabinLit(a) {
  if (a.phase === "climb") return a.z >= a.ground + STACK_LEVEL;
  if (!a.route) return a.phase !== "approach" && a.phase !== "goaround";
  if (a.route.some((p) => p.node === LANDING_PATH[0][3])) return false;
  const lineUp = a.route.find((p) => p.lineUp);
  return lineUp ? a.next !== lineUp.node : !a.route.some((p) => p.takeoff);
}

/* At night, aircraft a's cabin windows (WINDOWS in poses.js) over it,
 * drawn as e, lit, marked glow; null while they are dark. */
aircraftMethods.cabinWindows = function (a, e) {
  if (!isOn(MODE_NIGHT) || !cabinLit(a)) return null;
  const out = partOf(e, WINDOWS);
  out.glow = true;
  return out;
};

/* The lit cabin windows, and the red and green lights on the wingtips
 * (lights.js), of the aircraft over the clouds, placed as their sprites
 * are (aircraftSprites()), the wingtips' while they blink on; those under
 * the clouds come with their aircraft (landingSprites()). */
aircraftMethods.aircraftLights = function () {
  if (!isOn(SHOW_AIRCRAFT)) return [];
  const out = [];
  this.aircraft.forEach((a) => {
    if (!aboveClouds(a) || a.gone) return;
    const e = this.aircraftSprite(a, a.x, a.y, a.z, true);
    if (!e) return;
    const cabin = this.cabinWindows(a, e);
    if (cabin) out.push(cabin);
    out.push(...this.wingtipLights(a, e));
  });
  return out;
};

/* Aircraft a's wingtip lights, red on the left, green on the right, by
 * its sprite e, while they blink on. */
aircraftMethods.wingtipLights = function (a, e) {
  const s = this.scale;
  if (!blinkOn(a.blink)) return [];
  return WINGTIPS[a.type].map((p, i) => lightSprite(pixelOf(e, p), e[5], e[6], s, i ? NAV_GREEN : null));
};

/* The supersonic one (SUPERSONIC) speeding up to its cruise: the moment it
 * gets there, `seconds` in, it breaks through with a boom (a.boomAt). Once,
 * and only coming up from below it: one already at it, as an arrival
 * comes in, never does. */
function noteBoom(a, seconds) {
  if (a.type !== SUPERSONIC || a.boomAt !== undefined) return;
  if (a.v < cruiseSpeed(a.type) - 1e-6) a.below = true;
  else if (a.below && !a.route && a.z >= FLIGHT_ALTITUDE) a.boomAt = seconds;
}

/* How strong aircraft a's Mach cone is at `seconds`, 0 to 1 (CONE_GLSL in
 * render/shaders/clouds.js): only as it breaks through (noteBoom()), there in BOOM_RISE
 * seconds and gone again BOOM_FADE seconds after it. */
const BOOM_RISE = 0.15, BOOM_HOLD = 0.35, BOOM_FADE = 1.5;
export function machCone(a, seconds) {
  if (a.boomAt === undefined) return 0;
  const t = seconds - a.boomAt;
  if (t < 0 || t >= BOOM_FADE) return 0;
  const rise = Math.min(1, t / BOOM_RISE), fade = t <= BOOM_HOLD ? 1 : 1 - (t - BOOM_HOLD) / (BOOM_FADE - BOOM_HOLD);
  return rise * fade * fade;
}

/* The Mach cones of the aircraft on screen for the shaders, as
 * { data, count } (MAX_CONES and CONE_GLSL in render/shaders/clouds.js): each one's
 * nose in canvas pixels, placed as its sprite is (aircraftSprite()), the
 * way back from it on the screen, its strength (machCone()) and the
 * scale; none while aircraft are hidden. */
const NOSE_AHEAD = 13;
aircraftMethods.coneUniforms = function () {
  let data = this.coneData || (this.coneData = new Float32Array(MAX_CONES * 8)), count = 0, s = this.scale;
  if (!isOn(SHOW_AIRCRAFT) || !isOn(FLAG_CONTRAILS)) return { data, count: 0 };
  this.aircraft.forEach((a) => {
    const strength = machCone(a, this.skyTime || 0);
    if (!strength || count >= MAX_CONES) return;
    const v = AIRCRAFT_VIEWS[a.type][seenDir(a.dir)], o = this.originAt(a.x, a.y), ux = Math.cos(a.heading), uy = Math.sin(a.heading);
    const nose = screenOf(a.x + ux * NOSE_AHEAD, a.y + uy * NOSE_AHEAD, a.z), ahead = screenOf(ux, uy);
    /* The middle of its sprite, as aircraftSprite() places it, moved to the nose. */
    const zoom = camera.zoom, px = o[0] + (nose[0] + (v[2] + v[0] / 2) * zoom) * s, py = o[1] + (nose[1] + (v[3] + v[1] / 2) * zoom) * s;
    const bx = -ahead[0], by = -ahead[1], n = Math.hypot(bx, by);
    data.set([px, py, bx / n, by / n, strength, s * zoom, 0, 0], count * 8);
    count++;
  });
  return { data, count };
};

/* Landing aircraft below the clouds, as entries like vehicleSprites()'
 * in viewport.js: in the air and on the ground among the vehicles, behind
 * the trees and buildings nearer the viewer than the ground right under
 * them, which only those tall enough to reach up to them cover; and the
 * points of those that went into the hangar (dissolveSprites()). */
aircraftMethods.landingSprites = function () {
  if (!isOn(SHOW_AIRCRAFT)) return [];
  const out = [];
  this.aircraft.forEach((a) => {
    if (aboveClouds(a) || a.gone) return;
    /* To the screen pixel, so it glides (SMOOTH_VEHICLE_SHADER in land.js). */
    const e = this.aircraftSprite(a, a.x, a.y, a.z, true);
    if (!e) return;
    const p = this.nearCamera(a.x, a.y), tx = Math.floor(p[0] / 16), ty = Math.floor(p[1] / 16);
    /* What covers it covers its wingtip lights too, which come right after
     * it, as bright as lamps (lit). In the air no headlights reach it
     * (standing). */
    const flying = a.z > a.ground;
    out.push({ e, tx, ty, depth: nearness(...p), aircraft: !flying, standing: flying });
    const cabin = this.cabinWindows(a, e);
    if (cabin) out.push({ e: cabin, lit: true, windows: true, tx, ty, depth: nearness(...p) });
    this.wingtipLights(a, e).forEach((l) => { out.push({ e: l, lit: true, tx, ty, depth: nearness(...p) }); });
  });
  return out.concat(this.dissolveSprites());
};

/* An aircraft going into the hangar vanishes at its door, and one
 * leaving, out in the sky, breaking up into its pixels, which fly apart and go out one by one:
 * each sets off from where it was at DISSOLVE_SPEED sprite pixels a
 * second, away from the sprite's middle and DISSOLVE_RISE upwards, slows
 * down at DISSOLVE_DRAG and goes after DISSOLVE_LIFE seconds. */
const DISSOLVE_SPEED = [8, 30], DISSOLVE_RISE = [4, 16], DISSOLVE_DRAG = 2.5, DISSOLVE_LIFE = [0.3, 1.1];

/* Whether aircraft a is on the ground on its way into the hangar, near
 * enough for its walls to hide some of it. */
function atHangar(a) {
  return Boolean(a.hangar) && a.next === HANGAR && a.z === a.ground && Math.abs(a.x - a.hangar[0]) < 32 && a.y - a.hangar[1] < 48;
}

/* Whether aircraft a is in the hangar's tile, through its door. */
function inHangar(a) {
  return a.y < a.hangar[1] + 16 && a.x >= a.hangar[0];
}

/* The points the opaque pixels of the w by h cell at (sx, sy) of a picture
 * pix, { data, width }, break up into, as { x, y, vx,
 * vy, life }: where each was in the cell, its speed, and when it goes;
 * random numbers from random(). */
export function dissolvePoints(pix, sx, sy, w, h, random) {
  const out = [], cx = w / 2, cy = h / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (pix.data[((sy + y) * pix.width + sx + x) * 4 + 3] <= 128) continue;
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy, n = Math.hypot(dx, dy) || 1, angle = (random() - 0.5) * 0.8;
      const speed = between(DISSOLVE_SPEED), c = Math.cos(angle), s = Math.sin(angle);
      out.push({
        x, y, life: between(DISSOLVE_LIFE),
        vx: (dx * c - dy * s) / n * speed, vy: (dx * s + dy * c) / n * speed - between(DISSOLVE_RISE),
      });
    }
  }
  return out;
  function between(r) { return r[0] + random() * (r[1] - r[0]); }
}

/* Where point p is t seconds after setting off, as whole sprite pixels in
 * its cell, or null once it has gone. */
export function dissolveAt(p, t) {
  if (t >= p.life) return null;
  const f = (1 - Math.exp(-DISSOLVE_DRAG * t)) / DISSOLVE_DRAG;
  return [Math.round(p.x + p.vx * f), Math.round(p.y + p.vy * f)];
}

/* Aircraft a vanishing, at the hangar's door or far out in the sky
 * (flyDeparture()): its points, set off now, and up there its shadow's. In
 * the sky they go on the way it flew at first, slowing down. */
aircraftMethods.dissolve = function (a) {
  a.gone = true;
  const e = this.aircraftSprite(a, a.x, a.y, a.z, false);
  if (!e) return;
  const high = aboveClouds(a), shade = high && this.shadowSprite(a), points = (v) => dissolvePoints(picturedPose(v.pose), 0, 0, v[3], v[4], Math.random);
  this.dissolves = (this.dissolves || []).concat({
    plane: { type: a.type, dir: a.dir, facing: a.facing ?? turnOfPlane(a), pitch: a.pitch, bank: a.bank, off: a.off, x: a.x, y: a.y, z: a.z, hangar: a.hangar, next: a.next, ground: a.ground },
    high, vx: high ? Math.cos(a.heading) * a.v : 0, vy: high ? Math.sin(a.heading) * a.v : 0, t: 0,
    points: points(e), shadow: shade ? points(shade) : [],
  });
};

/* The points of the aircraft that vanish in the sky, `high`, or at the
 * hangar's door, as drawImage()'s arguments, each its `pixel` of the
 * aircraft, or of its shadow, with `shadow`. */
aircraftMethods.dissolvePixels = function (high, shadow) {
  const out = [], s = this.scale;
  (this.dissolves || []).forEach((d) => {
    if (d.high !== high) return;
    const f = (1 - Math.exp(-DISSOLVE_DRAG * d.t)) / DISSOLVE_DRAG, a = { ...d.plane, x: d.plane.x + d.vx * f, y: d.plane.y + d.vy * f };
    const e = shadow ? this.shadowSprite(a) : this.aircraftSprite(a, a.x, a.y, a.z, high);
    if (!e) return;
    (shadow ? d.shadow : d.points).forEach((p) => {
      const at = dissolveAt(p, d.t);
      if (!at || (e.pose.door && behindWall(e.pose, p, at))) return;
      const point = [e[0], 0, 0, 1, 1, e[5] + at[0] * s, e[6] + at[1] * s, s, s];
      point.pose = e.pose;
      point.pixel = [p.x, p.y];
      if (high) point.sunlit = sunlit(a);
      if (shadow) point.cast = { ...e.cast, soft: 0 };
      out.push(point);
    });
  });
  return out;
};

/* Whether point p of a vanishing aircraft has flown behind the hangar's
 * walls, now `at` pixel of `pose`: on them, and not in front from the start. */
function behindWall(pose, p, at) {
  const [u, v] = screenOf(...pose.door), on = (px, py) => onHangar(pose.box[0] + px + 0.5 - u, pose.box[1] + py + 0.5 - v);
  return on(at[0], at[1]) && !on(p.x, p.y);
}

/* Those at the hangar's door, as entries like vehicleSprites()' in
 * viewport.js, over everything on the ground. */
aircraftMethods.dissolveSprites = function () {
  return this.dissolvePixels(false).map((e) => ({ e, over: true }));
};

/* Draw the aircraft on their canvas over the clouds'; where WebGPU draws
 * them instead, brighter than white (watergpu.js), leave it empty. Only
 * where they were drawn last time is cleared, not the whole canvas. */
aircraftMethods.drawAircraft = function () {
  const sky = this.sky;
  if (!sky) return;
  if (sky.width !== this.canvas.width || sky.height !== this.canvas.height) {
    sky.width = this.canvas.width;
    sky.height = this.canvas.height;
    this.skyDrawn = [];
  }
  const ctx = penOf(sky);
  (this.skyDrawn || []).forEach((r) => { ctx.clearRect(r[0] - 1, r[1] - 1, r[2] + 2, r[3] + 2); });
  const drawn = this.skyDrawn = [];
  /* The GPU draws them where it draws the ground (makePlanes() in water.js, watergpu.js). */
  if (this.gpuWater?.active || this.water?.planesDrawn) return;
  ctx.imageSmoothingEnabled = false;
  this.aircraftSprites().concat(isOn(SHOW_AIRCRAFT) ? this.dissolvePixels(true) : []).forEach((e) => {
    ctx.drawImage(...canvasOf(e));
    drawn.push(e.slice(5));
  });
  /* At night, under the moon as the GPU shows the rest (NIGHT_GLSL);
   * their wingtip lights over that, by day too. */
  if (drawn.length && isOn(MODE_NIGHT)) {
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = NIGHT_VEIL;
    drawn.forEach((r) => { ctx.fillRect(r[0], r[1], r[2], r[3]); });
    ctx.restore();
  }
  this.aircraftLights().forEach((e) => {
    ctx.drawImage(...canvasOf(e));
    drawn.push(e.slice(5));
  });
};

/* The approach chart, which a click on the airport shows or hides, at the
 * copy of it nearest the camera: the stacks and the ways in from them, at the
 * heights they are flown, in steps of CHART_STEP, where the glide starts
 * (GLIDE_NAME), and the final approach's track on the ground. */
const AIRPORT_EXTENT = 6 * 16;
const CHART_LINE = "rgba(252, 252, 252, 0.95)", CHART_FAINT = "rgba(252, 252, 252, 0.6)", CHART_SHADOW = "rgba(0, 0, 0, 0.6)";
const CHART_STEP = 6, CHEVRON = 4;
const CHART_FONT = '"OpenTTD Small"', CHART_TEXT = 12;

aircraftMethods.toggleApproachChart = function () {
  this.approachChart = !this.approachChart;
};

/* The aircraft drawn at canvas pixel (px, py), the highest if several, or
 * null: on its sprite, or within PLANE_SLOP sprite pixels of it, as much
 * of a sprite's box is empty. */
const PLANE_SLOP = 3;
aircraftMethods.aircraftAt = function (px, py) {
  if (!isOn(SHOW_AIRCRAFT)) return null;
  let top = null;
  this.aircraft.forEach((a) => {
    if (a.gone || (top && top.z >= a.z)) return;
    const e = this.aircraftSprite(a, a.x, a.y, a.z, true);
    if (e && onPose(e, px, py, PLANE_SLOP)) top = a;
  });
  return top;
};

/* Whether canvas pixel (px, py) is on the airport's ground. */
aircraftMethods.hitsAirport = function (px, py) {
  const c = this.airportCorner();
  if (!c) return false;
  const s = this.scale, o = this.originAt(c[0], c[1]);
  const [wx, wy] = groundUnder((px - o[0]) / s, (py - o[1]) / s, c[2]), x = wx - c[0], y = wy - c[1];
  return x >= 0 && y >= 0 && x < AIRPORT_EXTENT && y < AIRPORT_EXTENT;
};

/* What the approach chart of `geo` is drawn of, in world points: each stack's
 * oval and the way in from it, the glide, its track on the ground, and where it
 * starts, straight up from `down`. */
function chartLines(geo) {
  /* `way`, each point `height(left)` over the runway, `left` from its end. */
  function flown(way, height) {
    const n = Math.ceil(way.length / CHART_STEP);
    return Array.from({ length: n + 1 }, (_, k) => {
      const d = way.length * k / n, [x, y] = placeOn(way, d);
      return [x, y, geo.ground + height(way.length - d)];
    });
  }
  const stacks = geo.stacks.map(({ round, approach, ends, name }) => {
    const oval = flown(round, () => STACK_LEVEL);
    return { name, oval, way: flown(approach, (left) => Math.min(STACK_LEVEL, glideHeight(left))), middle: [ends[0][0] - HOLD_LEG / 2, ends[0][1], oval[0][2]] };
  });
  const glide = [], ground = [], down = [geo.tx + GLIDE_FROM, geo.ty, geo.ground], from = [down[0], down[1], geo.ground + STACK_LEVEL];
  for (let d = GLIDE_FROM; d >= 0; d -= CHART_STEP) {
    glide.push([geo.tx + d, geo.ty, geo.ground + Math.min(STACK_LEVEL, glideHeight(d))]);
    ground.push([geo.tx + d, geo.ty, geo.ground]);
  }
  return { stacks, glide, ground, down, from };
}

/* Where the GPU draws the ground, the chart is on a canvas of its own over it,
 * drawn once and then only moved with the map, as drawing it, or anything on a
 * canvas as big as the screen, is slow in some browsers. Where the screen shows
 * brighter than white, another over that shows it so (hdrchart.js). CHART_MARGIN sprite pixels
 * round its lines are for its names. */
const CHART_MARGIN = 60;

/* A soft light round what is on `canvas`, under it, CHART_GLOW_REACH sprite pixels
 * of `s` wide: a shadow of all of it at once, then of that, as thin lines cast
 * a faint one. */
const CHART_GLOW = "rgba(255, 255, 255, 0.6)", CHART_GLOW_REACH = 7;
function addGlow(canvas, s) {
  const ctx = gpuPenOf(canvas);
  ctx.save();
  ctx.globalCompositeOperation = "destination-over";
  ctx.shadowColor = CHART_GLOW;
  ctx.shadowBlur = CHART_GLOW_REACH * s;
  ctx.shadowOffsetX = ctx.shadowOffsetY = 0;
  for (let i = 0; i < 2; i++) ctx.drawImage(canvas, 0, 0);
  ctx.restore();
}

/* The chart's layer, on the page over `below`: `box`, what is moved, with `canvas` in
 * it, and `bright`, the canvas brighter than white, once there is one. `redraw`
 * is called when the chart must be drawn again. */
function chartLayer(below, redraw) {
  const box = document.createElement("div"), canvas = document.createElement("canvas"), held = { box, canvas, bright: null, key: null, at: null };
  function again() {
    held.key = null;
    redraw();
  }
  box.id = "approach-chart";
  box.setAttribute("aria-hidden", "true");
  box.append(canvas);
  below.parentNode.insertBefore(box, below.nextSibling);
  hdrChart().then((bright) => {
    if (!bright) return;
    held.bright = bright;
    box.append(bright.canvas);
    onHdrChange(again);
    bright.lost.then(() => {
      bright.canvas.remove();
      held.bright = null;
      again();
    });
    again();
  });
  return held;
}

aircraftMethods.placeApproachChart = function () {
  const c = this.approachChart && this.airportCorner();
  let held = this.chartLayer;
  if (!c) {
    if (held) held.box.hidden = true;
    return;
  }
  if (!held) held = this.chartLayer = chartLayer(this.canvas, () => this.requestFrame());
  const { box, canvas, bright } = held, s = this.scale, dpr = pixelRatio(), key = [c, s, dpr, camera.values.uView, camera.values.uTurn].join();
  if (key !== held.key) {
    const { stacks, glide, ground, down, from } = chartLines(this.approachFor(c)), seen = [...stacks.flatMap(({ oval, way }) => [...oval, ...way]), ...glide, ...ground, down, from].map((p) => screenOf(...p));
    const [u, v] = screenOf(c[0], c[1]), [left, top, right, bottom] = [Math.min, Math.max].flatMap((of) => [0, 1].map((k) => seen.reduce((most, p) => of(most, p[k]), seen[0][k])));
    /* From where the airport's corner is, in canvas pixels, whole ones. */
    held.off = [left - u, top - v].map((d) => Math.floor((d - CHART_MARGIN) * s));
    canvas.width = Math.ceil((right - left + 2 * CHART_MARGIN) * s);
    canvas.height = Math.ceil((bottom - top + 2 * CHART_MARGIN) * s);
    box.style.width = `${canvas.width / dpr}px`;
    box.style.height = `${canvas.height / dpr}px`;
    this.drawApproachChart(gpuPenOf(canvas), [-u * s - held.off[0], -v * s - held.off[1]], () => addGlow(canvas, s));
    canvas.hidden = Boolean(bright && hdrWanted() && bright.show(canvas));
    if (bright) bright.canvas.hidden = !canvas.hidden;
    held.key = key;
    /* Once its font is there, again with that. */
    const font = `${CHART_TEXT}px ${CHART_FONT}`;
    if (document.fonts && !document.fonts.check(font)) {
      document.fonts.load(font).then((faces) => {
        if (faces.length) held.key = null;
        this.requestFrame();
      }, () => {});
    }
  }
  const corner = this.canvasPoint(c[0], c[1], 0), at = held.off.map((d, k) => (Math.round(corner[k]) + d) / dpr).join("px, ");
  if (at !== held.at) box.style.transform = `translate(${at}px)`;
  held.at = at;
  box.hidden = false;
};

/* Draw it on `ctx`, the map's origin at canvas pixel `o`; glow(), if given, is called
 * once its lines are drawn, before its names, which have none. */
aircraftMethods.drawApproachChart = function (ctx, o, glow) {
  const c = this.approachChart && this.airportCorner();
  if (!c) return;
  const s = this.scale, { stacks, glide, ground, down, from } = chartLines(this.approachFor(c));
  function at(p) { const [u, v] = screenOf(p[0], p[1], p[2]); return [o[0] + u * s, o[1] + v * s]; }
  function line(points, colour, dash) {
    ctx.strokeStyle = colour;
    ctx.setLineDash(dash);
    ctx.beginPath();
    points.forEach((p, i) => { const q = at(p); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
    ctx.stroke();
  }
  /* An arrowhead at world point p on the line from world point from,
   * pointing along it as drawn, CHEVRON sprite pixels long. */
  function chevron(from, p) {
    let q = at(p), f = at(from), dx = q[0] - f[0], dy = q[1] - f[1], n = Math.hypot(dx, dy) || 1;
    dx *= CHEVRON * s / n;
    dy *= CHEVRON * s / n;
    ctx.setLineDash([]);
    ctx.strokeStyle = CHART_LINE;
    ctx.beginPath();
    ctx.moveTo(q[0] - dx - dy, q[1] - dy + dx);
    ctx.lineTo(q[0], q[1]);
    ctx.lineTo(q[0] - dx + dy, q[1] - dy - dx);
    ctx.stroke();
  }
  function label(p, text) {
    const q = at(p);
    ctx.fillText(text, Math.round(q[0]), Math.round(q[1] - CHART_TEXT * s));
  }
  function marker(p) {
    const q = at(p), r = 2.5 * s;
    ctx.setLineDash([]);
    ctx.strokeStyle = CHART_LINE;
    ctx.beginPath();
    ctx.moveTo(q[0], q[1] - r);
    ctx.lineTo(q[0] + r, q[1] + r * 0.7);
    ctx.lineTo(q[0] - r, q[1] + r * 0.7);
    ctx.closePath();
    ctx.stroke();
  }
  ctx.save();
  ctx.lineWidth = Math.max(1, Math.round(s));
  ctx.lineJoin = "round";
  ctx.shadowColor = CHART_SHADOW;
  ctx.shadowOffsetX = ctx.shadowOffsetY = Math.max(1, Math.round(s));
  ctx.font = `${Math.round(CHART_TEXT * s)}px ${CHART_FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = CHART_LINE;
  stacks.forEach(({ oval, way }) => {
    line(oval, CHART_LINE, []);
    line(way, CHART_FAINT, [2 * s, 2 * s]);
    [[oval, 0.4], [oval, 0.9], [way, 0.2], [way, 0.45]].forEach(([points, part]) => { const k = Math.round(part * (points.length - 1)); chevron(points[k - 1], points[k]); });
    marker(oval[0]);
  });
  line(ground, CHART_FAINT, [2 * s, 2 * s]);
  line([from, down], CHART_FAINT, [s, 2 * s]);
  line(glide, CHART_LINE, []);
  marker(from);
  const half = Math.floor(glide.length / 2);
  chevron(glide[half - 1], glide[half]);
  if (glow) glow();
  stacks.forEach(({ name, middle }) => { label(middle, name); });
  label(from, GLIDE_NAME);
  ctx.restore();
};
