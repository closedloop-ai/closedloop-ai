import assert from "node:assert/strict";
import { test } from "vitest";
import { readZoneLessAsUtc } from "../src/main/database/db-helpers.js";

test("ISS-5496: a zone-less date-time gains the zone its text omits", () => {
  for (const value of [
    "2026-06-22T10:00:00",
    "2026-06-22T10:00",
    "2026-06-22T10:00:00.5",
    "2026-06-22T10:00:00.123",
  ]) {
    assert.equal(readZoneLessAsUtc(value), `${value}Z`);
  }
});

test("ISS-5496: a value that already names a zone is returned untouched", () => {
  for (const value of [
    "2026-06-22T10:00:00Z",
    "2026-06-22T10:00:00.000Z",
    "2026-06-22T10:00:00z",
    "2026-06-22T10:00:00+02:00",
    "2026-06-22T10:00:00-0500",
    "2026-06-22",
    "2026-06-22 10:00:00",
    "not-a-timestamp",
    "",
  ]) {
    assert.equal(readZoneLessAsUtc(value), value);
  }
});

test("ISS-8398: naming the zone makes the reading host-independent", () => {
  const previous = process.env.TZ;
  try {
    const named = readZoneLessAsUtc("2026-06-03T23:30:00");
    process.env.TZ = "UTC";
    const utc = new Date(Date.parse(named)).toISOString();
    process.env.TZ = "America/Chicago";
    const chicago = new Date(Date.parse(named)).toISOString();
    assert.equal(utc, "2026-06-03T23:30:00.000Z");
    assert.equal(chicago, utc, "the named zone is read the same on any host");
  } finally {
    if (previous === undefined) {
      Reflect.deleteProperty(process.env, "TZ");
    } else {
      process.env.TZ = previous;
    }
  }
});
