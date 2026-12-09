import assert from "node:assert/strict";
import { test } from "vitest";
import { capturedLocKpis } from "../src/main/database/local-insights-loc.js";

const NO_DELTAS = { klocDeltaPct: null, prSizeDeltaPct: null };

test("captured LOC KPIs name their population in the LABEL", () => {
  const kpis = capturedLocKpis(
    {
      totalLoc: 400,
      klocCaptured: 0.4,
      medianPrSize: 200,
      scanned: 3,
      prsWithoutKnownSize: 1,
    },
    NO_DELTAS
  );

  assert.equal(kpis.prSize.label, "Median captured PR size");
  assert.equal(kpis.kloc.label, "KLOC captured");
  assert.equal(kpis.prSize.key, "pr-size");
  assert.equal(kpis.kloc.key, "kloc");
});

test("ISS-8184: the raw-line twin names the same population, on the LOC vocabulary", () => {
  const kpis = capturedLocKpis(
    {
      totalLoc: 8987,
      klocCaptured: 9,
      medianPrSize: 200,
      scanned: 3,
      prsWithoutKnownSize: 1,
    },
    NO_DELTAS
  );

  assert.equal(kpis.loc.label, "Captured LOC");
  assert.notEqual(kpis.loc.label, "Merged LOC");
  assert.equal(kpis.loc.key, "loc");
  assert.equal(kpis.loc.value, 8987);
  assert.equal(kpis.kloc.value, 9);
  assert.notEqual(kpis.loc.value, (kpis.kloc.value as number) * 1000);
});

test("ISS-8184: an unsizable window dashes on BOTH vocabularies", () => {
  const kpis = capturedLocKpis(
    {
      totalLoc: 0,
      klocCaptured: null,
      medianPrSize: null,
      scanned: 2,
      prsWithoutKnownSize: 2,
    },
    NO_DELTAS
  );

  assert.equal(kpis.kloc.value, null);
  assert.equal(kpis.loc.value, null);
});
