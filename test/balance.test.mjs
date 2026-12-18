import assert from "node:assert/strict";
import { test } from "node:test";
import { balanceCookie, readBalance } from "../assets/js/page/balance.js";

test("the balance kept in a cookie reads back, among other cookies", () => {
  const cookie = balanceCookie(12345, true);
  assert.match(cookie, /^earned=12345; Max-Age=34560000; Path=\/; SameSite=Lax; Secure$/);
  assert.equal(readBalance("earned=12345"), 12345);
  assert.equal(readBalance("a=1; earned=900; b=2"), 900);
  assert.equal(readBalance("notearned=5; earned=7"), 7);
});

test("no cookie, or a broken one, is a balance of 0", () => {
  assert.equal(readBalance(""), 0);
  assert.equal(readBalance(undefined), 0);
  assert.equal(readBalance("earned=-3"), 0);
  assert.equal(readBalance("earned=abc"), 0);
  assert.equal(readBalance("myearned=10"), 0);
});

test("a balance is kept as whole dollars, never below 0", () => {
  assert.match(balanceCookie(10.7, false), /^earned=10;/);
  assert.match(balanceCookie(-5, false), /^earned=0;/);
  assert.doesNotMatch(balanceCookie(1, false), /Secure/);
});
