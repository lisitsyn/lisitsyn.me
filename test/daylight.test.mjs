import { test } from "node:test";
import assert from "node:assert/strict";
import { DARK_BELOW, DAY_LIGHT, MOST_ROOMS_LIT, NIGHT_LIGHT, SKY, roomsLit, skyLight, sunHeight } from "../assets/js/page/daylight.js";

test("the sun is as high as over England: low at a winter noon, high at a summer one, down by four on a December afternoon", () => {
  const at = (month, day, h, m = 0) => sunHeight(new Date(2026, month, day, h, m));
  assert.ok(Math.abs(at(11, 21, 12) - 14.6) < 1, `winter noon ${at(11, 21, 12).toFixed(1)}`);
  assert.ok(Math.abs(at(5, 21, 13) - 61.4) < 1.5, `summer noon ${at(5, 21, 13).toFixed(1)}`);
  assert.ok(at(11, 23, 15, 30) > 0 && at(11, 23, 16, 10) < 0, "December sunset between 15:30 and 16:10");
  assert.ok(at(11, 23, 17) < DARK_BELOW && at(11, 23, 15) > DARK_BELOW, "dark by 17:00, not at 15:00");
  assert.ok(at(5, 21, 22, 30) > -9 && at(5, 21, 2) < 0, "a midsummer night is short and light");
});

test("the light dims and warms smoothly as the sun goes down, into the moonlight", () => {
  assert.deepEqual(skyLight(40), DAY_LIGHT);
  assert.deepEqual(skyLight(-20), NIGHT_LIGHT);
  assert.deepEqual(NIGHT_LIGHT, [0.11, 0.15, 0.27, 0.45], "the night as it was");
  const brightness = (l) => 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
  let last = skyLight(SKY[0][0]);
  for (let h = SKY[0][0]; h >= SKY[SKY.length - 1][0]; h -= 0.25) {
    const l = skyLight(h);
    assert.ok(brightness(l) <= brightness(last) + 1e-9, `no brighter lower down at ${h}`);
    l.forEach((v, k) => assert.ok(Math.abs(v - last[k]) < 0.05, `no jump at ${h}`));
    last = l;
  }
  const gold = skyLight(4);
  assert.ok(gold[0] > gold[1] && gold[1] > gold[2], "golden as the sun goes down");
  const dusk = skyLight(-6);
  assert.ok(dusk[2] > dusk[0], "blue at dusk");
});

test("a chosen time stops the clock there, the light and the night following, until it is set going again", async () => {
  const { chooseTime, chosenTime, lightNow, mapTime, onTimeChange } = await import("../assets/js/page/daylight.js");
  const { clockTime } = await import("../assets/js/page/clock.js");
  const { MODE_NIGHT, isOn } = await import("../assets/js/page/settings.js");
  const told = [];
  onTimeChange((d) => told.push(clockTime(d)));
  chooseTime(12 * 60);
  const noon = Array.from(lightNow());
  chooseTime(23 * 60 + 5);
  assert.equal(clockTime(mapTime()), "23:05");
  assert.equal(chosenTime(), 23 * 60 + 5);
  assert.ok(isOn(MODE_NIGHT), "night at 23:05");
  assert.deepEqual(Array.from(lightNow()).map((v) => +v.toFixed(2)), NIGHT_LIGHT);
  chooseTime(12 * 60);
  assert.ok(!isOn(MODE_NIGHT), "day at noon");
  assert.deepEqual(Array.from(lightNow()), noon);
  chooseTime(-60);
  assert.equal(clockTime(mapTime()), "23:00", "wraps round the day");
  assert.deepEqual(told.slice(0, 2), ["12:00", "23:05"]);
  chooseTime(null);
  assert.equal(chosenTime(), null);
  assert.ok(Math.abs(mapTime() - new Date()) < 5000, "back on the visitor's clock");
});

test("with the daylight cycle off it is always day, and turned back on the hour's light returns", async () => {
  const { chooseTime, followTheSun, lightNow } = await import("../assets/js/page/daylight.js");
  const { EFFECT_DAYLIGHT, MODE_NIGHT, isOn, setOn } = await import("../assets/js/page/settings.js");
  const timers = [];
  const setInterval = globalThis.setInterval;
  globalThis.setInterval = (f) => { timers.push(f); return 0; };
  try { followTheSun(); } finally { globalThis.setInterval = setInterval; }
  chooseTime(23 * 60);
  assert.ok(isOn(MODE_NIGHT));
  setOn(EFFECT_DAYLIGHT, false);
  assert.ok(!isOn(MODE_NIGHT), "day with the cycle off");
  assert.deepEqual(Array.from(lightNow()), DAY_LIGHT);
  setOn(EFFECT_DAYLIGHT, true);
  assert.ok(isOn(MODE_NIGHT), "night again");
  assert.deepEqual(Array.from(lightNow()).map((v) => +v.toFixed(2)), NIGHT_LIGHT);
  chooseTime(null);
});

test("rooms go dark through the night: most lit in the evening, few in the small hours, with no jump, midnight's included", () => {
  const at = (m) => roomsLit(new Date(2026, 11, 26, Math.floor(m / 60) % 24, m % 60));
  assert.ok(at(20 * 60) > 0.45 && at(23 * 60) < at(21 * 60) && at(3 * 60) < 0.1 && at(7 * 60) > 0.35);
  for (let m = 0; m < 1440; m++) {
    assert.ok(Math.abs(at(m + 1) - at(m)) < 0.01, `no jump at minute ${m}`);
    assert.ok(at(m) > 0 && at(m) <= MOST_ROOMS_LIT);
  }
});

test("vehicles put their lights on one by one before it is dark, their beams growing, and none by day", async () => {
  const { beamStrength, chooseTime, vehicleLit } = await import("../assets/js/page/daylight.js");
  const { EFFECT_DAYLIGHT, MODE_NIGHT, isOn, setOn } = await import("../assets/js/page/settings.js");
  const lit = () => Array.from({ length: 100 }, (_, i) => vehicleLit(i)).filter(Boolean).length;
  chooseTime(12 * 60);
  assert.equal(lit(), 0, "none at noon");
  let last = 0, beam = beamStrength(), some = false, allBefore = false;
  for (let m = 12 * 60; m < 24 * 60; m++) {
    chooseTime(m);
    const n = lit(), b = beamStrength();
    assert.ok(n >= last && b >= beam && b - beam < 0.05, `no lights off, no jump at ${m}`);
    if (n > 0 && n < 100) some = true;
    if (n === 100 && !isOn(MODE_NIGHT)) allBefore = true;
    last = n;
    beam = b;
  }
  assert.ok(some && allBefore, "one by one, and all before the night");
  assert.equal(beam, 1);
  setOn(EFFECT_DAYLIGHT, false);
  assert.equal(lit(), 0, "none with the daylight cycle off");
  setOn(EFFECT_DAYLIGHT, true);
  chooseTime(null);
});
