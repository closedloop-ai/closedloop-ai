import assert from "node:assert/strict";
import { afterAll, test } from "vitest";
import {
  formatLocalDayKey,
  localCutoffDay,
} from "../src/main/database/db-helpers.js";

const ORIGINAL_TZ = process.env.TZ;
process.env.TZ = "America/Chicago";
afterAll(() => {
  if (ORIGINAL_TZ === undefined) {
    Reflect.deleteProperty(process.env, "TZ");
  } else {
    process.env.TZ = ORIGINAL_TZ;
  }
});

test("formatLocalDayKey formats the Date's LOCAL calendar day", () => {
  assert.equal(
    formatLocalDayKey(new Date("2026-03-10T04:30:00.000Z")),
    "2026-03-09"
  );
  assert.equal(
    formatLocalDayKey(new Date("2026-01-05T18:00:00.000Z")),
    "2026-01-05"
  );
});

test("localCutoffDay returns the inclusive LOCAL cutoff for the window", () => {
  const now = new Date("2026-06-15T12:00:00.000Z");
  assert.equal(localCutoffDay(1, now), "2026-06-15");
  assert.equal(localCutoffDay(7, now), "2026-06-09");
});

test("localCutoffDay buckets by LOCAL day across a UTC boundary", () => {
  const now = new Date("2026-07-01T02:00:00.000Z");
  assert.equal(localCutoffDay(1, now), "2026-06-30");
});

test("localCutoffDay does not mutate the injected now", () => {
  const now = new Date("2026-06-15T12:00:00.000Z");
  const before = now.getTime();
  localCutoffDay(30, now);
  assert.equal(now.getTime(), before);
});
