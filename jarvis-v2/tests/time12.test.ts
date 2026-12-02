import test from "node:test";
import assert from "node:assert/strict";
import { fmtClock12, fmtHHMM12 } from "../lib/time12";

test("fmtClock12 uses 12-hour AM/PM", () => {
  const am = new Date(2026, 11, 2, 9, 5, 0);
  const pm = new Date(2026, 11, 2, 13, 39, 42);
  const noon = new Date(2026, 11, 2, 12, 0, 0);
  const mid = new Date(2026, 11, 2, 0, 15, 0);
  assert.equal(fmtClock12(am), "9:05 AM");
  assert.equal(fmtClock12(pm, true), "1:39:42 PM");
  assert.equal(fmtClock12(noon), "12:00 PM");
  assert.equal(fmtClock12(mid), "12:15 AM");
});

test("fmtHHMM12 converts schedule source times", () => {
  assert.equal(fmtHHMM12("09:00"), "9:00 AM");
  assert.equal(fmtHHMM12("13:30"), "1:30 PM");
  assert.equal(fmtHHMM12("00:05"), "12:05 AM");
  assert.equal(fmtHHMM12("not-a-time"), "not-a-time");
});
