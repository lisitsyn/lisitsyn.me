/*
 * Aircraft arriving now and then, above the clouds, leaving contrails,
 * then sequenced down onto the airport, where they land and taxi into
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
import { MAX_HEIGHT_LEVEL } from "../world/map.js";
import { directionOf } from "./helicopter.js";
import { doorFrom, onHangar, touchesWalls } from "./hangar.js";
import { NAV_GREEN, blinkOn, lightSprite, onPose } from "./lights.js";
import { SHADOW, WINDOWS, easeTurn, endOf, partOf, pixelOf, poseOf, poseSprite, seat, steepness, turnBetween, turnOf, turnOfDir } from "./poses.js";
import { castBy, shadowOf } from "./shadows.js";
import { steerAfter } from "./taxiing.js";
import { canvasOf, picturedPose } from "../render/posepictures.js";
import { FLAG_CONTRAILS, MODE_NIGHT, NIGHT_VEIL, SHOW_AIRCRAFT, SHOW_CALLS, isOn } from "../page/settings.js";
import { TEXT_HEIGHT, TEXT_RISE } from "../extras/money.js";
import { penOf } from "../render/pen.js";
import { groundUnder, screenOf } from "../world/camera.js";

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
 * down at SUPERSONIC_SLOWING to FLIGHT_SPEED by where it turns onto the
 * sequencing leg. Breaking through to it, it shows a Mach cone for a
 * moment (machCone()). */
const SUPERSONIC = 5, SUPERSONIC_PACE = 2, SUPERSONIC_SLOWING = 20;
export function cruiseSpeed(type) { return type === SUPERSONIC ? SUPERSONIC_PACE * FLIGHT_SPEED : FLIGHT_SPEED; }
/* An arrival's speed `left` world units before where it turns in (a.join),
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

/* Every flight is an arrival at the City Airport (airport.js): it comes
 * in at cruising height, leaving a contrail, and is sequenced onto the
 * final approach as larger airports do with "point merge" (Eurocontrol,
 * https://www.eurocontrol.int/concept/point-merge), flown on the eight
 * headings the sprites have, so every leg is straight and every turn a
 * multiple of 45 degrees. On one side of the extended runway
 * centreline, SIDE (+y), a sequencing leg runs through SEQUENCE: from a
 * fix, parallel to the runway and outbound, then at 45 degrees and then
 * square towards the centreline, half an octagon around a merge point
 * MERGE out along the centreline (the point merge arc, in straight
 * pieces). An aircraft flies in on one of the eight headings to the
 * leg's fix, where it starts down to SEQUENCE_LEVEL and its contrail
 * stops, and follows the sequencing leg until the aircraft ahead of it
 * are SEPARATION further on. Then it turns in for the merge point on at
 * most two legs, each on one of the eight headings (mergeRoute()), and
 * from it along the centreline. It glides down GLIDE_SLOPE world units
 * per unit flown, rounding out over the last FLARE units, and touches
 * down at the runway's far end. World units: SEQUENCE from the merge
 * point, for the +y side (the -y side's, which the functions here take
 * too, is its mirror); TOUCHDOWN from the airport's north corner, which
 * is airport_movement.h _airport_moving_data_city's 14,
 * and the runway runs towards -x. */
const TOUCHDOWN = [89, 87];
const SIDE = 1;
const MERGE = 112;
const SEQUENCE = [[-60, 176], [60, 176], [150, 86], [150, 64]];
const SEQUENCE_LEVEL = 72;             // world units above the runway
const SEPARATION = 320;                // world units of flight
const GLIDE_SLOPE = 0.75;
const FLARE = 48;
/* Flying: world units per second sequencing, turning in for the merge,
 * and over the runway's end; how fast it changes speed (per second), how
 * fast it turns (radians a second), and how fast it comes down (world
 * units a second). It turns from one leg onto the next as it nears their
 * corner, so it rolls out on the next leg; off a leg, it heads back for it
 * at TRACK_GAIN radians per world unit off, up to TRACK_MAX. Within
 * FINAL_LOCK of touchdown it is on the centreline. An aircraft not
 * cleared to turn in by the end of its sequencing leg holds there
 * (HOLD_LEG) and tries again. */
const ARC_SPEED = 52, MERGE_SPEED = 46, TOUCHDOWN_SPEED = 40;
const ACCELERATION = 10;
const TURN_RATE = 2.0;
const DESCENT_RATE = 40;
const TRACK_GAIN = 1 / 40, TRACK_MAX = 0.3;
const FINAL_LOCK = 48;
/* An aircraft on final within DECISION of touchdown while another is
 * still on the runway (on its row of tiles, RUNWAY_ROW world units from
 * the airport's north corner) goes around: it climbs back up at
 * CLIMB_RATE world units a second, straight ahead to MISSED past the
 * airport's far end, square out to its sequencing leg's line and back
 * along it to its fix, and is sequenced again from there. */
const DECISION = 40;
const RUNWAY_ROW = 80;
const MISSED = 48;
const CLIMB_RATE = 20;
const OCTANT = Math.PI / 4;
/* Holding, as published on the approach chart: an aircraft not cleared
 * to turn in by its sequencing leg's end holds there, at the holding fix
 * HOLD_NAME. At the fix it turns, the hold's way, onto the outbound leg,
 * flies HOLD_LEG world units along it, turns back through a half circle
 * and flies the inbound course to the fix, where it turns in if the
 * runway will likely be clear, else holds again; cleared() may let it
 * turn in on the inbound leg. Aircraft holding at a fix at once are
 * stacked HOLD_STACK apart, the first in lowest. The hold is laid out
 * (chooseHold()) so that it is never over a town: at the leg's end, its
 * inbound course the leg's last piece's, towards the centreline, and
 * turning away from the runway, if that keeps HOLD_TOWN_GAP tiles off
 * every town's edge and HOLD_FACTORY_GAP off every factory and power
 * station, else the nearest that does, turned, the other way
 * round, its fix further back along the leg or the leg itself further
 * out (LEG_SHIFTS), and off the airport and
 * the final approach (HOLD_FINAL_GAP world units), with a way in for
 * the merge point from its fix (mergeRoute()), and with neither the leg
 * nor the ways in crossing it (crossesHold()); where none does, the one
 * nothing crosses that keeps farthest off them. The leg, as flown, ends
 * at the hold's fix. */
const HOLD_LEG = 64, HOLD_STACK = 16, HOLD_NAME = "PURRS", HOLD_TOWN_GAP = 2, HOLD_FACTORY_GAP = 2, HOLD_FINAL_GAP = 40;
/* What air traffic control tells an arrival, under its CALLSIGN and a
 * number from CALLSIGN_NUMBERS, rises above it in grey like the money
 * text (money.js), as controllers say it: its fix and level as it sets
 * off; to hold, and at what level when stacked; its turn for the merge
 * point; clearance for the ILS approach as it heads for the merge point,
 * and to land, with the wind, as it passes it; a go-around; and where
 * to turn off the runway and taxi to. Levels are in feet: SEQUENCE_LEVEL
 * is FEET_SEQUENCE, each FEET_STEP world units FEET_STEP_FEET more. The
 * runway is RUNWAY: it lands towards -x, north-east on screen, as
 * OpenTTD's north is up, heading 045. The wind blows from WIND_FROM
 * degrees at WIND_KNOTS, tens of degrees and knots picked per call, down
 * the runway, as it would be for landing on it. A call waits until the aircraft is on screen: the
 * first while it flies in, the others CALL_WAIT seconds, then they lapse.
 * It starts CALL_RISE world units above the aircraft, which must be
 * CALL_MARGIN sprite pixels in from the screen's sides, and the text's
 * height and rise in from its top, so all of it is seen. */
const CALLSIGN = "OTD", CALLSIGN_NUMBERS = [10, 99];
const TEXT_ATC = "#a8a8a8";
const CALL_WAIT = 2, CALL_RISE = 10, CALL_MARGIN = 80;
const FEET_SEQUENCE = 4000, FEET_STEP = 16, FEET_STEP_FEET = 1000;
const RUNWAY = "05", WIND_FROM = [2, 8], WIND_KNOTS = [3, 14];
/* At most this many aircraft are in the air for the airport at once. */
const MAX_ARRIVALS = 4;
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
 * _airport_fta_city goes: terminal 1 (2) and back by the centre;
 * terminal 2 (3) by the taxiway (6); then on along LANDING_PATH from
 * position `rejoin`. Each way turns a corner of its own ("2a", "3a")
 * where OpenTTD's goes straight, so every stretch is on one of the eight
 * Directions. Terminal 3 (4), in the airport's north corner behind
 * terminal 2's taxiway, is left unused: too far out of the way. At its stand an aircraft stops, turns to face the terminal
 * (Direction SW or SE, as there), and stands for GATE_TIME seconds. One
 * aircraft to a terminal: it holds it until it rejoins, so no two
 * aircraft ever meet head on, on a way in and out of a terminal. */
const TAXI_SPEED = 16, SW = 5, SE = 3;
const GATE_PATHS = [
  { to: [[44, 59, "2a"]], stand: [26, 41, SW, 2], away: [[44, 59, "2a"], [44, 63, 7]], rejoin: 6 },
  { to: [[80, 27, 6], [75, 22, "3a"]], stand: [56, 22, SE, 3], away: [[75, 22, "3a"], [80, 27, 6]], rejoin: 1 },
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
const TURN_TIME = 0.4;
/* At the runway's start a departure stands LINE_UP_TIME, turning round as
 * it is drawn (taxiing.js). */
const STOP_TIME = 0.6, LINE_UP_TIME = 2.4, CREEP = 2;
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
 * one of the eight headings, as every leg is, so it is drawn facing the
 * way it flies, not sliding sideways. */
const DEPART_STRAIGHT_MAX = 220;
/* And no two fly in alike: each arrival is turned in no sooner than a
 * random distance, up to VECTOR_LATE, along its sequencing leg, as ATC
 * vectors some in sooner than others. */
const VECTOR_LATE = 200;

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
 * in from off screen, at the copy of the airport nearest the camera, to
 * the fix of a side picked at random, on whichever of the headings
 * inboundHeadings() allows passes nearest a random point near the
 * screen's middle. With no airport on the map, no aircraft fly. */
aircraftMethods.launchAircraft = function () {
  const corner = this.airportCorner();
  if (!corner || this.aircraft.filter((a) => !a.route && a.phase !== "climb").length >= MAX_ARRIVALS) return;
  const z = FLIGHT_ALTITUDE + Math.random() * 60;
  const halfW = this.canvas.width / this.scale / 2, halfH = this.canvas.height / this.scale / 2;
  const su = this.cu + (Math.random() - 0.5) * halfW, sv = this.cv + (Math.random() - 0.5) * halfH;
  /* What is under it at height z, at the airport's copy. */
  const [cx, cy] = groundUnder(su, sv, z);
  const geo = this.approachFor(corner), side = SIDE;
  /* Back from that point until off screen: a world unit moves the
   * aircraft at least 2 screen pixels, past the screen's half diagonal
   * and the sprite's size. */
  const start = inboundStart(geo, side, cx, cy, (Math.sqrt(halfW * halfW + halfH * halfH) + 80) / 2);
  const x = start[0], y = start[1], ux = Math.cos(start[2]), uy = Math.sin(start[2]);
  const type = Math.floor(Math.random() * AIRCRAFT_VIEWS.length), back = TRAIL_BACK[type];
  const a = newArrival(geo, type, x, y, z, side, null);
  /* Where the engines are as the flight starts, when, and how they move:
   * on at its speed, until it slows (updateAircraft()). */
  const trail = a.trail = {
    type, seed: Math.random(), start: this.skyTime, end: null,
    x: x - ux * back, y: y - uy * back, z, vx: ux * a.v, vy: uy * a.v,
  };
  this.contrails.push(trail);
  a.blink = Math.random();
  a.callsign = CALLSIGN + Math.round(randomBetween(CALLSIGN_NUMBERS));
  say(a, `DIRECT ${FIX_NAMES[side]}, DESCEND ${feet(SEQUENCE_LEVEL)}`);
  this.aircraft.push(a);
  this.updateMode();
};

/* Where the approach lies for an airport with its north corner at
 * corner[0], corner[1] and its ground at corner[2]; with `world`, its
 * hold laid out off the towns (chooseHold()). */
export function approachGeometry(corner, world) {
  const tx = corner[0] + TOUCHDOWN[0], ty = corner[1] + TOUCHDOWN[1];
  const g = {
    ax: corner[0], ay: corner[1], ground: corner[2], tx, ty, mx: tx + MERGE, my: ty,
    hangar: [corner[0] + HANGAR_TILE[0] * 16, corner[1] + HANGAR_TILE[1] * 16],
  };
  if (world) {
    g.holds = {};
    g.holds[SIDE] = chooseHold(g, SIDE, world);
  }
  return g;
}

/* The hold of `side` (HOLD_NAME), as { fix, inbound, turn, leg }:
 * where, the inbound course, which way it turns, +1 or -1 radians a
 * radian, and the sequencing leg as flown, which ends at the fix. */
export function holdingFix(g, side) {
  if (g.holds?.[side]) return g.holds[side];
  const legs = sequencePath(g, side), fix = legs[legs.length - 1];
  return { fix, inbound: headingOf(legs[legs.length - 2], fix), turn: side, leg: legs };
}

/* Hold `hold` as flown, the world points round it every `steps`th of a
 * turn or a leg, from the fix. */
export function holdTrack(hold, steps) {
  let p = hold.fix.slice(), h = hold.inbound, track = [p.slice()], r = ARC_SPEED / TURN_RATE;
  [Math.PI, HOLD_LEG, Math.PI, HOLD_LEG].forEach((piece, k) => {
    for (let n = 0; n < steps; n++) {
      if (k % 2 === 0) {
        const dh = hold.turn * piece / steps, chord = 2 * r * Math.sin(Math.abs(dh) / 2);
        p = [p[0] + Math.cos(h + dh / 2) * chord, p[1] + Math.sin(h + dh / 2) * chord];
        h += dh;
      } else p = [p[0] + Math.cos(h) * piece / steps, p[1] + Math.sin(h) * piece / steps];
      track.push(p.slice());
    }
  });
  return track;
}

/* The ways in the approach chart shows from sequencing leg `legs` to the
 * merge point (mergeRoute()), each as its points: CHART_FAN of them, from
 * points spread along where aircraft may turn in, which it looks for
 * every CHART_STEP; none if there is no such point. */
export function turnInLanes(g, legs) {
  const ways = [];
  for (let i = 1; i < legs.length; i++) {
    const p = legs[i - 1], h = headingOf(p, legs[i]), n = Math.hypot(legs[i][0] - p[0], legs[i][1] - p[1]);
    for (let d = 0; d < n; d += CHART_STEP) {
      const x = p[0] + Math.cos(h) * d, y = p[1] + Math.sin(h) * d, way = mergeRoute(g, x, y, h, ARC_SPEED);
      if (way) ways.push([[x, y]].concat(way.path.slice(0, 3)));
    }
  }
  return ways.length ? Array.from({ length: CHART_FAN }, (_, k) => ways[Math.round(k * (ways.length - 1) / (CHART_FAN - 1))]) : [];
}

/* The way in for the merge point from the fix of `hold`, as those of
 * turnInLanes(); null if there is none. */
export function holdExit(g, hold) {
  const way = mergeRoute(g, hold.fix[0], hold.fix[1], hold.inbound, ARC_SPEED);
  return way && [hold.fix].concat(way.path.slice(0, 3));
}

/* Whether the line through the points `lane` crosses the oval of `hold`:
 * goes more than LANE_GRAZE world units inside it, looking every
 * CHART_STEP, as lanes may join it or run along it. */
const LANE_GRAZE = 3;
export function crossesHold(hold, lane) {
  const r = ARC_SPEED / TURN_RATE, c = Math.cos(hold.inbound), s = Math.sin(hold.inbound);
  /* The middle of the half circle at the fix; the other's is HOLD_LEG behind it. */
  const mx = hold.fix[0] - s * hold.turn * r, my = hold.fix[1] + c * hold.turn * r;
  return lane.some((q, i) => {
    const p = lane[Math.max(i - 1, 0)], n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / CHART_STEP);
    for (let j = 1; j <= n; j++) {
      const x = p[0] + (q[0] - p[0]) * j / n - mx, y = p[1] + (q[1] - p[1]) * j / n - my, back = -(x * c + y * s);
      if (Math.hypot(back - Math.max(0, Math.min(HOLD_LEG, back)), y * c - x * s) < r - LANE_GRAZE) return true;
    }
    return false;
  });
}

/* The places a hold can be along the sequencing leg `legs` of `side`, the
 * nearest to the usual one first, as { fix, inbound, turn, leg, lanes }:
 * its fix at the leg's end or back from it, every tile, the leg then
 * ending there, but LEG_LEAST world units long still (lanes() is it and
 * its ways in); its course turned by octants from the
 * leg's there, and round either way. */
const LEG_LEAST = 100;
function holdPlaces(g, side, legs) {
  const pieces = [], options = [];
  let total = 0;
  for (let j = 1; j < legs.length; j++) {
    const length = Math.hypot(legs[j][0] - legs[j - 1][0], legs[j][1] - legs[j - 1][1]);
    pieces.push({ from: legs[j - 1], to: legs[j], length, index: j });
    total += length;
  }
  for (let back = 0; back <= total - LEG_LEAST; back += 16) {
    /* The point `back` along the leg from its end, and the leg up to it. */
    let left = back, at = pieces.length - 1;
    while (at > 0 && left > pieces[at].length) left -= pieces[at--].length;
    const piece = pieces[at], f = 1 - left / piece.length, course = headingOf(piece.from, piece.to);
    const fix = [piece.from[0] + (piece.to[0] - piece.from[0]) * f, piece.from[1] + (piece.to[1] - piece.from[1]) * f];
    const leg = legs.slice(0, piece.index).concat([fix]);
    let found = null;
    /* Worked out when first asked for: most places are over something. */
    const lanes = () => found || (found = [leg].concat(turnInLanes(g, leg)));
    for (let k = 0; k < 8; k++) {
      [side, -side].forEach((turn, i) => {
        const inbound = course + k * OCTANT;
        options.push({ fix, inbound, turn, leg, lanes, off: back / 16 + Math.abs(angleDiff(inbound, course)) * 2 + i });
      });
    }
  }
  return options.sort((a, b) => a.off - b.off);
}

/* The sequencing legs to look for a hold along: the usual one, then those
 * going LEG_STEP world units further on before they turn, or as much
 * further from the runway, up to LEG_STEPS times either, the least of
 * both first; as [on, from]. */
const LEG_STEP = 32, LEG_STEPS = 5;
const LEG_SHIFTS = Array.from({ length: (LEG_STEPS + 1) ** 2 }, (_, i) => [i % (LEG_STEPS + 1) * LEG_STEP, Math.floor(i / (LEG_STEPS + 1)) * LEG_STEP])
  .sort((a, b) => a[0] + a[1] - b[0] - b[1] || a[1] - b[1]);

/* The hold of `side` for approach g over `world` (see HOLD_NAME): the
 * first of holdPlaces(), along the first of LEG_SHIFTS that has one,
 * whose track and middle keep off the towns, the factories and power
 * stations, the airport and the final, and which no lane crosses. */
export function chooseHold(g, side, world) {
  const usual = holdingFix(g, side), P = (world.size - 1) * 16;
  /* How far point p is, in tiles, from the edge of the nearest town less
   * HOLD_TOWN_GAP, or from the nearest factory or power station's tile
   * less HOLD_FACTORY_GAP; -Infinity over the airport or the final. */
  const n = world.size - 1;
  function factoryRoom(p) {
    if (!world.factoryTile) return Infinity;
    let tx = Math.floor(p[0] / 16), ty = Math.floor(p[1] / 16), reach = HOLD_FACTORY_GAP + 1, least = Infinity;
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const x = ((tx + dx) % n + n) % n, y = ((ty + dy) % n + n) % n;
        if (world.factoryTile[x + y * world.size] < 0) continue;
        /* From p to the nearest point of that tile, in tiles. */
        const ex = Math.max((tx + dx) * 16 - p[0], 0, p[0] - (tx + dx + 1) * 16), ey = Math.max((ty + dy) * 16 - p[1], 0, p[1] - (ty + dy + 1) * 16);
        least = Math.min(least, Math.hypot(ex, ey) / 16 - HOLD_FACTORY_GAP);
      }
    }
    return least;
  }
  function room(p) {
    if (p[0] > g.ax - HOLD_FINAL_GAP && p[0] < g.mx + HOLD_FINAL_GAP && Math.abs(p[1] - g.ty) < HOLD_FINAL_GAP) return -Infinity;
    if (p[0] > g.ax - HOLD_FINAL_GAP && p[0] < g.ax + AIRPORT_EXTENT + HOLD_FINAL_GAP && p[1] > g.ay - HOLD_FINAL_GAP && p[1] < g.ay + AIRPORT_EXTENT + HOLD_FINAL_GAP) return -Infinity;
    return (world.towns || []).reduce((least, town) => {
      let dx = p[0] - (town.x * 16 + 8), dy = p[1] - (town.y * 16 + 8);
      dx -= Math.round(dx / P) * P;
      dy -= Math.round(dy / P) * P;
      return Math.min(least, Math.hypot(dx, dy) / 16 - Math.sqrt(town.radii[0]) - HOLD_TOWN_GAP);
    }, factoryRoom(p));
  }
  /* The first clear of them all; or, if none is, the one that keeps
   * farthest off, of those no lane crosses. */
  let best = null;
  for (const [on, from] of LEG_SHIFTS) {
    /* Its turn stays 45 degrees: as much further on as from the runway. */
    const legs = usual.leg.map((p, i) => [p[0] + (i > 1 ? on + from : i ? on : 0), p[1] + (i < 2 ? side * from : 0)]);
    for (const option of holdPlaces(g, side, legs)) {
      const track = holdTrack(option, 8), mid = track[Math.floor(track.length / 2)];
      /* The middle of the oval too, so no town sits inside it. */
      const inside = [(option.fix[0] + mid[0]) / 2, (option.fix[1] + mid[1]) / 2];
      let least = Infinity;
      /* No further once it is no better than the best. */
      for (const p of [inside].concat(track)) {
        least = Math.min(least, room(p));
        if (best && least <= best.least) break;
      }
      if (least === -Infinity || (best && least <= best.least)) continue;
      /* From its fix, on its inbound course, a way in for the merge point. */
      const out = holdExit(g, option);
      if (!out || option.lanes().length < 2 || option.lanes().concat([out]).some((lane) => crossesHold(option, lane))) continue;
      const hold = { fix: option.fix, inbound: option.inbound, turn: option.turn, leg: option.leg };
      if (least >= 0) return hold;
      best = { hold, least };
    }
  }
  return best ? best.hold : usual;
}

/* The approach to the airport at `corner` (approachGeometry()), with its
 * hold laid out for this map, worked out once for each place it is. */
aircraftMethods.approachFor = function (corner) {
  const key = corner.join(), held = this.approaches || (this.approaches = {});
  return held[key] || (held[key] = approachGeometry(corner, this.world));
};

/* The sequencing leg of `side` (+1 towards +y), its fix first. */
export function sequencePath(geo, side) {
  return SEQUENCE.map((p) => [geo.mx + p[0], geo.my + side * p[1]]);
}

/* The headings an arrival may fly in on to the fix of `side`: the eight,
 * less those that would have it turn back on itself or cross the
 * centreline to its fix. */
export function inboundHeadings(side) {
  const all = [];
  for (let k = -2; k <= 2; k++) if (side * k <= 1) all.push(side * k * OCTANT);
  return all;
}

/* Where an arrival for `side` starts, as [x, y, heading]: `reach` back
 * from the point nearest (cx, cy) on the line to the fix, on whichever
 * of inboundHeadings() has that line pass nearest (cx, cy) before the
 * fix; when none passes it before the fix, `reach` back from the fix on
 * the heading that comes nearest to. */
export function inboundStart(geo, side, cx, cy, reach) {
  let fix = holdingFix(geo, side).leg[0], best = null;
  inboundHeadings(side).forEach((h) => {
    const ux = Math.cos(h), uy = Math.sin(h), dx = fix[0] - cx, dy = fix[1] - cy;
    const before = dx * ux + dy * uy, off = before >= 0 ? Math.abs(dx * uy - dy * ux) : Infinity;
    if (!best || off < best.off || (off === Infinity && best.off === Infinity && before > best.before)) best = { h, before, off };
  });
  const back = Math.max(best.before, 0) + reach;
  return [fix[0] - Math.cos(best.h) * back, fix[1] - Math.sin(best.h) * back, best.h];
}

/* An aircraft at (x, y, z) flying straight for the fix of `side`, up to
 * where it starts turning onto the sequencing leg (a.join), so it rolls
 * out on it. */
/* Arrivals land first come, first served: each gets the next place in
 * the queue (queued), and is cleared to merge only after every one ahead
 * of it is (cleared()); one that goes around joins the back of it. */
let queued = 0;

export function newArrival(geo, type, x, y, z, side, trail) {
  const path = holdingFix(geo, side).leg, fix = path[0], heading = Math.atan2(fix[1] - y, fix[0] - x);
  const lead = Math.min(turnLead(FLIGHT_SPEED, angleDiff(headingOf(fix, path[1]), heading)), Math.hypot(fix[0] - x, fix[1] - y));
  const join = [fix[0] - Math.cos(heading) * lead, fix[1] - Math.sin(heading) * lead];
  return {
    type, x, y, z, v: inboundSpeed(type, Math.hypot(join[0] - x, join[1] - y)), heading,
    dir: directionOf(Math.cos(heading), Math.sin(heading)), turn: 0, geo, ground: geo.ground,
    hangar: geo.hangar, side, fix, join,
    prev: fix, path: path.slice(1), phase: "inbound", trail: trail || null, place: ++queued,
    onLeg: 0, vectorAfter: Math.random() * VECTOR_LATE,
  };
}

/* World units an aircraft d from touchdown glides above the runway. */
export function glideHeight(d) {
  return d >= FLARE ? GLIDE_SLOPE * (d - FLARE / 2) : GLIDE_SLOPE * d * d / (2 * FLARE);
}

function angleDiff(a, b) { return Math.atan2(Math.sin(a - b), Math.cos(a - b)); }
function headingOf(p, q) { return Math.atan2(q[1] - p[1], q[0] - p[0]); }

/* How far before a corner turning dh radians at speed v starts, to roll out on the next leg. */
function turnLead(v, dh) { return v / TURN_RATE * Math.tan(Math.min(Math.abs(dh), 2.6) / 2); }

/* The way in for the merge point from (x, y) flying heading h at speed
 * v, as { path, length }: on to where the first turn ends, one leg on
 * one of the eight headings and one on the next, to the merge point,
 * then the centreline to touchdown; length is the flight left to
 * touchdown. Of the two orders of the legs, the one whose first turn is
 * the smaller. Null when the legs are too short for their turns or the
 * second would meet the centreline at more than 45 degrees. */
export function mergeRoute(geo, x, y, h, v) {
  const m = [geo.mx, geo.my], bearing = Math.atan2(m[1] - y, m[0] - x);
  const lo = Math.floor(bearing / OCTANT) * OCTANT, hi = lo + OCTANT;
  const first = Math.abs(angleDiff(lo, h)) <= Math.abs(angleDiff(hi, h)) ? lo : hi, second = first === lo ? hi : lo;
  const l0 = turnLead(v, angleDiff(first, h)), c = [x + Math.cos(h) * l0, y + Math.sin(h) * l0];
  /* m - c = a (first) + b (second). */
  const dx = m[0] - c[0], dy = m[1] - c[1], det = Math.cos(first) * Math.sin(second) - Math.sin(first) * Math.cos(second);
  const a = (dx * Math.sin(second) - dy * Math.cos(second)) / det, b = (Math.cos(first) * dy - Math.sin(first) * dx) / det;
  const l1 = turnLead(v, angleDiff(second, first)), l2 = turnLead(v, angleDiff(Math.PI, second));
  if (Math.abs(angleDiff(Math.PI, second)) > OCTANT + 1e-9 || a < l0 + l1 || b < l1 + l2) return null;
  const corner = [c[0] + Math.cos(first) * a, c[1] + Math.sin(first) * a];
  return { path: [c, corner, m, [geo.tx, geo.ty]], length: l0 + a + b + MERGE };
}

/* World units of flight left to touchdown for an aircraft turned in for
 * the merge point, or that would be if it turned in now (Infinity when
 * it cannot). */
export function toTouchdown(a) {
  const g = a.geo;
  if (a.phase !== "merge") {
    const r = mergeRoute(g, a.x, a.y, a.heading, a.v);
    return r ? r.length : Infinity;
  }
  let d = 0, p = [a.x, a.y];
  a.path.forEach((q) => { d += Math.hypot(q[0] - p[0], q[1] - p[1]); p = q; });
  return d;
}

/* May aircraft a turn in now, with `length` left to touchdown: has every
 * aircraft ahead of it in the queue turned in, and is every one turned in
 * SEPARATION ahead of or behind it, counting one still on the runway as
 * at touchdown? */
function cleared(a, length, all) {
  return all.every((b) => {
    if (b === a) return true;
    if (b.departing && b.ready) return departureAllows(b, a, length, all);
    /* Ahead in the queue and not on final yet. */
    if (!b.route && b.phase !== "merge" && b.place < a.place) return false;
    if (b.phase === "merge") return Math.abs(length - toTouchdown(b)) >= SEPARATION;
    return !(b.route && b.y >= a.geo.ay + RUNWAY_ROW) || length >= SEPARATION;
  });
}

/* Whether departure b lets arrival a, `length` from touchdown, turn in,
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
      if (c.phase === "merge") wait = Math.max(wait, toTouchdown(c) / TOUCHDOWN_SPEED + RUNWAY_CLEAR);
      else if (c.route && !c.ready && c.y >= g.ay + RUNWAY_ROW) wait = Math.max(wait, runwayLeft(c, all));
    });
  }
  return length / MERGE_SPEED >= wait + departLeft(b) + DEPART_MARGIN;
}

/* At its leg's end, rather than circle (the orbit), aircraft a turns in
 * if it will likely find the runway clear: with `length` to touchdown,
 * at MERGE_SPEED, it reaches DECISION out no sooner than LIKELY_MARGIN
 * after each aircraft ahead of it has left the runway: one in the air
 * landing at TOUCHDOWN_SPEED, the slowest it lands, then RUNWAY_CLEAR on
 * it, as a landing takes to roll off it; one on it already in what
 * it has left of that (runwayLeft()). And it is still MIN_SPACING behind
 * the one ahead in the air. The queue is kept, and those behind it as
 * cleared() has them. */
const LIKELY_MARGIN = 1, MIN_SPACING = 160;
export function likelyClear(a, length, all) {
  const arrives = (length - DECISION) / MERGE_SPEED;
  return all.every((b) => {
    if (b === a) return true;
    if (b.departing && b.ready) return departureAllows(b, a, length, all);
    if (!b.route && b.phase !== "merge" && b.place < a.place) return false;
    if (b.phase === "merge") {
      const ahead = toTouchdown(b);
      if (ahead > length) return ahead - length >= SEPARATION;
      return length - ahead >= MIN_SPACING && arrives >= ahead / TOUCHDOWN_SPEED + RUNWAY_CLEAR + LIKELY_MARGIN;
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
 * for, turning standing where it is more than a Direction step off, and
 * standing where it stops; plus wait(q) before going on to each point q. */
function offRunway(x, y, v, dir, route, row, wait) {
  let t = 0;
  for (let i = 0; i < route.length && y >= row; i++) {
    const q = route[i], len = Math.hypot(q.x - x, q.y - y), d = len > 0 ? directionOf(q.x - x, q.y - y) : dir;
    t += wait(q);
    if (dirSteps(dir, d) > 1) {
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

/* Turn aircraft a in from its leg to the merge point along `way` (mergeRoute()). */
function turnIn(a, way) {
  a.phase = "merge";
  a.prev = [a.x, a.y];
  a.path = way.path;
  a.holding = null;
  a.level = SEQUENCE_LEVEL;
  say(a, `TURN ${angleDiff(headingOf(way.path[0], way.path[1]), a.heading) > 0 ? "LEFT" : "RIGHT"} DIRECT MERGE`);
}

/* Turn aircraft a towards heading h, at most TURN_RATE * dt. */
function turnTowards(a, h, dt) {
  const d = angleDiff(h, a.heading), max = TURN_RATE * dt;
  a.heading += Math.max(-max, Math.min(max, d));
}

/* Steer aircraft a along its legs, from a.prev through a.path, for dt
 * seconds: onto the next leg as it nears their corner, back onto its leg
 * when off it. Returns false past the end of the last leg. */
function followLegs(a, dt) {
  let h = headingOf(a.prev, a.path[0]);
  while (a.path.length > 1) {
    const next = headingOf(a.path[0], a.path[1]);
    const left = (a.path[0][0] - a.x) * Math.cos(h) + (a.path[0][1] - a.y) * Math.sin(h);
    if (left > turnLead(a.v, angleDiff(next, h))) break;
    a.prev = a.path.shift();
    a.turning = true;
    h = next;
  }
  const off = (a.y - a.prev[1]) * Math.cos(h) - (a.x - a.prev[0]) * Math.sin(h);
  if (a.turning && Math.abs(angleDiff(h, a.heading)) < 0.05) a.turning = false;
  turnTowards(a, a.turning ? h : h - Math.max(-TRACK_MAX, Math.min(TRACK_MAX, off * TRACK_GAIN)), dt);
  return (a.path[0][0] - a.x) * Math.cos(h) + (a.path[0][1] - a.y) * Math.sin(h) > 0 || a.path.length > 1;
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
  return FEET_SEQUENCE + Math.round((level - SEQUENCE_LEVEL) / FEET_STEP) * FEET_STEP_FEET;
}


/* Aircraft a, at its leg's end and not cleared, holds there: the lowest
 * level free in the stack at its fix among all aircraft `all`. */
function enterHold(a, all) {
  a.phase = "hold";
  a.holding = { stage: 0, done: 0 };
  const taken = all.filter((b) => b !== a && b.phase === "hold" && b.side === a.side).map((b) => b.level);
  let level = SEQUENCE_LEVEL;
  while (taken.includes(level)) level += HOLD_STACK;
  a.level = level;
  say(a, `HOLD AT ${HOLD_NAME}${level > SEQUENCE_LEVEL ? `, MAINTAIN ${feet(level)}` : " AS PUBLISHED"}`);
}

/* Fly aircraft a round its hold (HOLD_LEG) for dt seconds, among all
 * aircraft `all`: stage 0 the turn onto the outbound leg, from whatever
 * way it comes, 1 the outbound leg, 2 the turn inbound, 3 the inbound
 * leg to the fix. */
function flyHold(a, dt, all) {
  let h = a.holding, hold = holdingFix(a.geo, a.side), way;
  if (h.stage === 0 || h.stage === 2) {
    /* The hold's way round, as far as onto the leg's course. */
    if (h.need === undefined) {
      const want = hold.inbound + (h.stage === 0 ? Math.PI : 0);
      h.need = ((hold.turn * (want - a.heading)) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
    }
    const turn = Math.min(TURN_RATE * dt, h.need - h.done);
    a.heading += hold.turn * turn;
    h.done += turn;
    if (h.done < h.need) return;
    h.done = 0;
    h.need = undefined;
    h.stage++;
    a.heading = hold.inbound + (h.stage === 1 ? Math.PI : 0);
    if (h.stage === 3) {
      a.prev = [hold.fix[0] - Math.cos(hold.inbound) * HOLD_LEG, hold.fix[1] - Math.sin(hold.inbound) * HOLD_LEG];
      a.path = [hold.fix];
      a.turning = false;
    }
  } else if (h.stage === 1) {
    h.done += a.v * dt;
    if (h.done >= HOLD_LEG) {
      h.done = 0;
      h.stage = 2;
    }
  } else {
    way = mergeRoute(a.geo, a.x, a.y, a.heading, a.v);
    if (way && cleared(a, way.length, all)) return turnIn(a, way);
    if (followLegs(a, dt)) return;
    /* At the fix: in if the runway will likely be clear, else round again. */
    if (way && likelyClear(a, way.length, all)) return turnIn(a, way);
    h.stage = 0;
  }
}

/* The tower's calls to aircraft a on its way in: cleared for the ILS
 * approach once it heads for the merge point, to land once past it. */
function callFinal(a) {
  const calls = a.towerCalls || (a.towerCalls = {});
  if (!calls.ils && a.path.length <= 2) {
    calls.ils = true;
    say(a, `CLEARED ILS ${RUNWAY}`);
  } else if (!calls.land && a.path.length <= 1) {
    calls.land = true;
    say(a, `RUNWAY ${RUNWAY} CLEARED TO LAND, WIND ${String(a.wind.from).padStart(3, "0")} ${a.wind.knots}`);
  }
}

/* Abort the landing: from where it is, straight ahead along the
 * centreline to MISSED past the airport, square out to the line of the
 * sequencing leg of its side, and back along it to the fix. */
function goAround(a) {
  const g = a.geo, x = g.ax - MISSED, y = a.fix[1];
  a.phase = "goaround";
  a.place = ++queued;
  say(a, `GO AROUND, CLIMB ${feet(SEQUENCE_LEVEL)}`);
  a.level = SEQUENCE_LEVEL;
  a.towerCalls = null;
  a.wind = null;
  a.onLeg = 0;
  a.prev = [a.x, a.y];
  a.path = [[x, g.ty], [x, y], a.fix].concat(holdingFix(g, a.side).leg.slice(1));
  a.turning = false;
}

/* Fly arriving aircraft a for dt seconds, among all aircraft `all`, up
 * to touchdown, then hand it to flyLanding() along landingRoute(). Returns
 * false once it is in the hangar. */
export function flyArrival(a, dt, all) {
  if (a.phase === "climb") return flyDeparture(a, dt);
  if (a.route) return flyLanding(a, dt, all);
  let g = a.geo, step;
  if (a.phase === "inbound") {
    const ex = a.join[0] - a.x, ey = a.join[1] - a.y, left = Math.hypot(ex, ey);
    /* At its cruising speed, slowing down to FLIGHT_SPEED by the join. */
    a.v = inboundSpeed(a.type, left);
    step = a.v * dt;
    if (step < left) {
      a.x += ex / left * step;
      a.y += ey / left * step;
      return true;
    }
    a.x = a.join[0];
    a.y = a.join[1];
    a.v = FLIGHT_SPEED;
    a.phase = "arc";
    a.turning = true;
  }
  if (a.phase === "goaround" && a.prev === a.fix) a.phase = "arc";
  if (a.phase === "arc") {
    const way = mergeRoute(g, a.x, a.y, a.heading, a.v);
    a.onLeg = (a.onLeg || 0) + a.v * dt;
    if (way && !a.turning && a.onLeg >= (a.vectorAfter || 0) && cleared(a, way.length, all)) turnIn(a, way);
    else if (!followLegs(a, dt)) {
      /* At the leg's end: in if the runway will likely be clear, else hold. */
      if (way && likelyClear(a, way.length, all)) turnIn(a, way);
      else enterHold(a, all);
    }
  } else if (a.phase === "hold") flyHold(a, dt, all);
  if (a.phase === "merge") {
    if (!a.wind) a.wind = pickWind();
    callFinal(a);
  }
  if (a.phase === "merge" && a.x - g.tx <= DECISION && mustGoAround(a, all)) goAround(a);
  let along = a.x - g.tx, target = a.phase !== "merge" ? ARC_SPEED
    : along < MERGE ? TOUCHDOWN_SPEED + (MERGE_SPEED - TOUCHDOWN_SPEED) * Math.max(along, 0) / MERGE : MERGE_SPEED;
  a.v += Math.max(-ACCELERATION * dt, Math.min(ACCELERATION * dt, target - a.v));
  step = a.v * dt;
  if (a.phase === "merge" && along <= FINAL_LOCK) {
    /* On the centreline: what is left off it closes by touchdown. */
    const next = Math.max(along - step, 0);
    a.y = g.ty + (a.y - g.ty) * (along > 0 ? next / along : 0);
    a.x = g.tx + next;
    a.heading = Math.PI;
  } else {
    if (a.phase === "merge" || a.phase === "goaround") followLegs(a, dt);
    a.x += Math.cos(a.heading) * step;
    a.y += Math.sin(a.heading) * step;
  }
  a.dir = directionOf(Math.cos(a.heading), Math.sin(a.heading));
  along = a.x - g.tx;
  const level = g.ground + (a.phase === "merge" ? Math.min(SEQUENCE_LEVEL, glideHeight(Math.max(along, 0))) : a.level || SEQUENCE_LEVEL);
  a.z = a.z > level ? Math.max(level, a.z - DESCENT_RATE * dt) : Math.min(level, a.z + CLIMB_RATE * dt);
  if (a.phase === "merge" && along <= 0) {
    /* Touchdown. */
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
  if (gate === null || gate === undefined) return holdShort(land);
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
 * other aircraft is on it, and every arrival turned in for the merge
 * point touches down no sooner than a has lifted off (departLeft()),
 * with DEPART_MARGIN to spare. */
export function takeoffClear(a, all) {
  const g = a.geo, need = departLeft(a) + DEPART_MARGIN;
  return all.every((b) => {
    if (b === a) return true;
    if (b.route && b.y >= g.ay + RUNWAY_ROW) return false;
    return b.phase !== "merge" || toTouchdown(b) / Math.max(b.v, TOUCHDOWN_SPEED) >= need;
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
    /* Facing more than a Direction step off the way: turn standing, so it
     * never rolls sideways, then set off from a standstill. */
    if (dist > 0 && !face(a, directionOf(dx, dy))) {
      steer(a, directionOf(dx, dy), left);
      a.v = 0;
      a.from = undefined;
      break;
    }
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
    if (p.v === 0) a.hold = p.hold || STOP_TIME;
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

/* Whether a landed aircraft faces Direction `to`, turned the one step
 * round onto it at once if it was one off, as at a corner of its way,
 * where it turns as it rolls on. Every stretch of its way is on one of
 * the eight Directions (GATE_PATHS), so it never moves sideways. */
function face(a, to) {
  if (dirSteps(a.dir, to) === 1) {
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
  steerAfter(a, flown, dt);
  const bank = a.route ? 0 : -BANK * turnBetween(before, a.facing) / dt, up = a.z - from[2];
  let pitch = 0;
  if (!a.route && up > 0 && flown) pitch = PITCH * steepness(up, flown);
  else if (!a.route && up < 0) pitch = a.z - a.ground < FLARE_HEIGHT ? FLARE_PITCH : SINK_PITCH;
  const share = 1 - Math.exp(-LEAN_RATE * dt);
  a.bank = (a.bank ?? 0) + (Math.max(-MOST_BANK, Math.min(MOST_BANK, bank)) - (a.bank ?? 0)) * share;
  a.pitch = (a.pitch ?? 0) + (Math.min(MOST_PITCH, pitch) - (a.pitch ?? 0)) * share;
}

/* The wind an aircraft lands in, as the tower gives it (callFinal()):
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
  const landing = a.phase === "merge" && !!a.wind;
  if (landing) a.felt = { wind: a.wind, share: a.felt?.share ?? 0, time: a.felt?.time ?? 0 };
  const felt = a.felt;
  if (!felt) return;
  felt.time += dt;
  felt.share = Math.max(0, Math.min(1, felt.share + (landing ? dt : -dt) / WIND_ONSET));
  const high = Math.max(0, Math.min(1, (a.z - a.ground) / SETTLE_HEIGHT));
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
    turn: -Math.max(-MOST_CRAB, Math.min(MOST_CRAB, CRAB * cross)) * high,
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
  const c = a.call, s = this.scale, o = this.originAt(a.x, a.y);
  c.age += dt;
  const [u, feet] = screenOf(a.x, a.y, a.z), v = feet - CALL_RISE - TEXT_HEIGHT;
  const px = o[0] + u * s, py = o[1] + v * s;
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
  const w = a.sway, shadow = part === SHADOW, turn = (a.facing ?? turnOfPlane(a)) + (w ? w.turn : 0);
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
  if (!shadow && atHangar(a)) {
    const u = x - a.hangar[0], v = y - a.hangar[1];
    pose.door = doorFrom(pose, (v - u) * 2 + off[0], u + v + off[1]);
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
  const t = Math.min(1, Math.max(0, (a.z - CLOUD_MIDDLE) / (FLIGHT_ALTITUDE - CLOUD_MIDDLE)));
  return t * t * (3 - 2 * t);
}

function aboveClouds(a) { return a.z > CLOUD_MIDDLE; }

/* The aircraft, those vanishing up there (dissolve()) and, at night, their wingtip lights over the clouds, for
 * their canvas (drawAircraft(), or watergpu.js): the lights marked glow. */
aircraftMethods.skySprites = function () {
  return this.aircraftSprites().concat(isOn(SHOW_AIRCRAFT) ? this.dissolvePixels(true) : [], this.aircraftLights());
};

/* Whether aircraft a has its cabin lights on at night: off, as airlines
 * have them, from when it turns in to land till it is off the runway, and
 * from when it lines up to take off till it is up at SEQUENCE_LEVEL. */
export function cabinLit(a) {
  if (a.phase === "climb") return a.z >= a.ground + SEQUENCE_LEVEL;
  if (!a.route) return a.phase !== "merge" && a.phase !== "goaround";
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
    const v = AIRCRAFT_VIEWS[a.type][a.dir], o = this.originAt(a.x, a.y), ux = Math.cos(a.heading), uy = Math.sin(a.heading);
    const nose = screenOf(a.x + ux * NOSE_AHEAD, a.y + uy * NOSE_AHEAD, a.z), ahead = screenOf(ux, uy);
    /* The middle of its sprite, as aircraftSprite() places it, moved to the nose. */
    const px = o[0] + (nose[0] + v[2] + v[0] / 2) * s, py = o[1] + (nose[1] + v[3] + v[1] / 2) * s;
    const bx = -ahead[0], by = -ahead[1], n = Math.hypot(bx, by);
    data.set([px, py, bx / n, by / n, strength, s, 0, 0], count * 8);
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
    out.push({ e, tx, ty, depth: p[0] + p[1], aircraft: !flying, standing: flying });
    const cabin = this.cabinWindows(a, e);
    if (cabin) out.push({ e: cabin, lit: true, windows: true, tx, ty, depth: p[0] + p[1] });
    this.wingtipLights(a, e).forEach((l) => { out.push({ e: l, lit: true, tx, ty, depth: p[0] + p[1] }); });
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

/* The approach chart, which a click on the airport shows or hides: the
 * paths arrivals fly at the copy of the airport nearest the camera, drawn
 * at the heights they fly them, as a point merge chart shows them. Each
 * fix (named in FIX_NAMES by side) starts a sequencing leg, flown
 * towards the centreline, with a hold at its end (HOLD_LEG), drawn in
 * CHART_HOLD_STEPS pieces a turn or a leg; CHART_FAN dashed ways in
 * (mergeRoute()), from points spread along each sequencing leg where
 * aircraft may turn in, lead to the merge point, those that join the
 * centreline before it along it, at the heights flown (flown()); and the
 * final approach glides from there down onto the runway, over its track
 * on the ground. */
const AIRPORT_EXTENT = 6 * 16;
const CHART_LINE = "rgba(252, 252, 252, 0.95)", CHART_FAINT = "rgba(252, 252, 252, 0.6)", CHART_SHADOW = "rgba(0, 0, 0, 0.6)";
const CHART_FAN = 4, CHART_STEP = 2, CHEVRON = 4, CHART_HOLD_STEPS = 16;
const FIX_NAMES = { "-1": "ZOOMY", "1": "NAPPY" };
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
  const u = (px - o[0]) / (2 * s), v = (py - o[1]) / s + c[2];
  const x = (v - u) / 2 - c[0], y = (v + u) / 2 - c[1];
  return x >= 0 && y >= 0 && x < AIRPORT_EXTENT && y < AIRPORT_EXTENT;
};

/* What the chart looks like on screen, for drawOverlay() to tell when to draw it again. */
aircraftMethods.approachChartKey = function () {
  const c = this.approachChart && this.airportCorner();
  return c ? this.originAt(c[0], c[1]).concat(c).join() : "";
};

aircraftMethods.drawApproachChart = function () {
  const c = this.approachChart && this.airportCorner();
  if (!c) return;
  const geo = this.approachFor(c), ctx = this.ctx, s = this.scale, o = this.originAt(c[0], c[1]);
  const top = geo.ground + SEQUENCE_LEVEL, mz = geo.ground + Math.min(SEQUENCE_LEVEL, glideHeight(MERGE));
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
  function label(p, text, below) {
    const q = at(p);
    ctx.fillText(text, Math.round(q[0]), Math.round(q[1] + (below ? 1 : -1) * CHART_TEXT * s));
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
  const merge = [geo.mx, geo.my, mz];
  function up(p) { return [p[0], p[1], top]; }
  /* A way in, as world points, at the height an aircraft flies it, every
   * CHART_STEP along it: level until the glide down takes over
   * (flyArrival()), so every way in ends on the same line into the merge
   * point. */
  function flown(points) {
    const out = [];
    points.forEach((q, i) => {
      const from = i ? points[i - 1] : q, n = Math.max(1, Math.ceil(Math.hypot(q[0] - from[0], q[1] - from[1]) / CHART_STEP));
      for (let j = i ? 1 : 0; j <= n; j++) {
        const x = from[0] + (q[0] - from[0]) * j / n, y = from[1] + (q[1] - from[1]) * j / n;
        out.push([x, y, geo.ground + Math.min(SEQUENCE_LEVEL, glideHeight(Math.max(x - geo.tx, 0)))]);
      }
    });
    return out;
  }
  [SIDE].forEach((side) => {
    const hold = holdingFix(geo, side), legs = hold.leg, lanes = turnInLanes(geo, legs), out = holdExit(geo, hold);
    /* From the hold too, unless that is the leg's last way in. */
    if (out && Math.abs(angleDiff(hold.inbound, headingOf(legs[legs.length - 2], hold.fix))) > 0.01) lanes.push(out);
    lanes.forEach((lane) => { line(flown(lane), CHART_FAINT, [2 * s, 2 * s]); });
    line(legs.map(up), CHART_LINE, []);
    for (let i = 1; i < legs.length; i++) {
      const from = legs[i - 1], to = legs[i];
      chevron(up(from), up([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]));
    }
    marker(up(legs[0]));
    label(up(legs[0]), FIX_NAMES[side], false);
    /* The hold at the leg's end, as flown (flyHold()), and its fix. */
    const track = holdTrack(hold, CHART_HOLD_STEPS).map(up);
    line(track, CHART_LINE, []);
    const mid = CHART_HOLD_STEPS + CHART_HOLD_STEPS / 2;
    chevron(track[mid - 1], track[mid]);
    marker(up(hold.fix));
    label(up(hold.fix), HOLD_NAME, true);
  });
  const glide = [], ground = [];
  for (let d = MERGE; d >= 0; d -= 4) {
    glide.push([geo.tx + d, geo.ty, geo.ground + Math.min(SEQUENCE_LEVEL, glideHeight(d))]);
    ground.push([geo.tx + d, geo.ty, geo.ground]);
  }
  line(ground, CHART_FAINT, [2 * s, 2 * s]);
  line([merge, [geo.mx, geo.my, geo.ground]], CHART_FAINT, [s, 2 * s]);
  line(glide, CHART_LINE, []);
  const half = Math.floor(glide.length / 2);
  chevron(glide[half - 1], glide[half]);
  marker(merge);
  label(merge, "MERGE", false);
  ctx.restore();
};
