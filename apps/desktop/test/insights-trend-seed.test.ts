import assert from "node:assert/strict";
import { InsightsPeriod } from "@closedloop-ai/loops-api/insights";
import { test } from "vitest";
import { resolveRange } from "../src/main/database/local-insights-range.js";
import { insightsTrendSeedAt } from "./e2e/helpers/insights-trend-seed.js";

const RUN_DAYS = [
  new Date("2026-05-15T12:00:00.000Z"),
  new Date("2026-08-13T09:00:00.000Z"),
  new Date("2027-01-01T23:59:59.000Z"),
  new Date("2031-06-30T00:00:00.000Z"),
];

test("the seed lands inside the trend window on every run day", () => {
  for (const now of RUN_DAYS) {
    const seed = insightsTrendSeedAt(now);
    const range = resolveRange(InsightsPeriod.All, now);

    assert.ok(
      seed.toISOString() >= range.trendStartIso,
      `seed ${seed.toISOString()} fell before trendStart ${range.trendStartIso} for run day ${now.toISOString()}`
    );
    assert.ok(
      seed.toISOString() <= range.endIso,
      `seed ${seed.toISOString()} is in the future for run day ${now.toISOString()}`
    );
  }
});

test("the seed is strictly in the past, so it can never race the run clock", () => {
  for (const now of RUN_DAYS) {
    assert.ok(
      insightsTrendSeedAt(now).getTime() < now.getTime(),
      `seed must precede ${now.toISOString()}`
    );
  }
});

test("the replacement seeds in range on the day the literal one aged out", () => {
  const retiredLiteral = new Date("2026-05-15T12:00:00.000Z");
  const now = new Date("2026-08-13T15:35:00.000Z");
  const range = resolveRange(InsightsPeriod.All, now);

  assert.ok(
    retiredLiteral.toISOString() < range.trendStartIso,
    "the retired literal seed should be OUT of range on the day the suite went red"
  );
  assert.ok(
    insightsTrendSeedAt(now).toISOString() >= range.trendStartIso,
    "the replacement seed must be in range on that same day"
  );
});
