import assert from "node:assert/strict";
import { describe, test } from "vitest";
import type { TokenUsageRow } from "../src/main/agent-sync/agent-session-read-model.js";
import {
  resolveStoredTokenUsageCostUsd,
  resolveTokenUsageCostUsd,
} from "../src/main/agent-sync/agent-session-token-cost-resolution.js";
import {
  type BranchUsageRow,
  priceBranchRows,
  sumStoredBranchCost,
} from "../src/main/branch/branch-usage-projection.js";

const FLAT_MODEL = "claude-sonnet-4-6";
const OBSERVED_AT_ISO = "2026-08-01T00:00:00Z";
const PRE_RATE_CHANGE_ISO = "2026-01-15T00:00:00Z";

function usageRow(overrides: Partial<TokenUsageRow> = {}): TokenUsageRow {
  return {
    session_id: "sess-1",
    model: FLAT_MODEL,
    input_tokens: 1000,
    output_tokens: 500,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    created_at: OBSERVED_AT_ISO,
    ...overrides,
  };
}

function branchRow(overrides: Partial<BranchUsageRow> = {}): BranchUsageRow {
  return {
    owner: "alice",
    model: FLAT_MODEL,
    inputTokens: 1000,
    outputTokens: 500,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    billingMode: "api",
    timestamp: new Date(OBSERVED_AT_ISO),
    ...overrides,
  };
}

describe("ISS-5385 site #1: resolveTokenUsageCostUsd", () => {
  test("a stored cost wins outright, even when it disagrees with list price", () => {
    const stored = 0.999;
    const row = usageRow({ cost_usd_estimated: stored });

    assert.equal(resolveTokenUsageCostUsd(row), stored);
    assert.notEqual(
      resolveTokenUsageCostUsd(usageRow()),
      stored,
      "the same row without a stored cost derives something else entirely"
    );
  });

  test("a stored cost of exactly 0 is a value, not an absence", () => {
    assert.equal(
      resolveStoredTokenUsageCostUsd(usageRow({ cost_usd_estimated: 0 })),
      0
    );
    assert.equal(
      resolveTokenUsageCostUsd(usageRow({ cost_usd_estimated: 0 })),
      0
    );
  });

  test("no stored cost falls through to derivation rather than reporting absence", () => {
    const derived = resolveTokenUsageCostUsd(
      usageRow({ cost_usd_estimated: null })
    );

    assert.ok(derived !== undefined);
    assert.ok(derived > 0);
  });

  test("absence is spelled `undefined` here — a third spelling", () => {
    const unpriced = resolveTokenUsageCostUsd(
      usageRow({ model: "", cost_usd_estimated: null })
    );

    assert.equal(unpriced, undefined);
    assert.equal(priceBranchRows([branchRow({ model: "" })]), null);
    assert.equal(
      sumStoredBranchCost([branchRow({ storedCostUsd: null })]),
      null
    );
  });

  test("site #1 forwards created_at as observedAt — observable across a real rate change", () => {
    const overThreshold = { input_tokens: 1_000_000, cost_usd_estimated: null };
    const preWindow = resolveTokenUsageCostUsd(
      usageRow({ ...overThreshold, created_at: PRE_RATE_CHANGE_ISO })
    );
    const undated = resolveTokenUsageCostUsd(
      usageRow({ ...overThreshold, created_at: null })
    );
    const garbageDate = resolveTokenUsageCostUsd(
      usageRow({ ...overThreshold, created_at: "not-a-date" })
    );

    assert.ok(preWindow !== undefined && undated !== undefined);
    assert.ok(
      preWindow > undated,
      "the historical rate must actually be applied — this fails if observedAt stops being forwarded"
    );
    assert.equal(
      garbageDate,
      undated,
      "an unparseable timestamp degrades to the undated rate, it does not fail the row"
    );
  });

  test("absence is spelled `undefined` here even on the corrupt-count path", () => {
    const corruptSplit = resolveTokenUsageCostUsd(
      usageRow({
        cost_usd_estimated: null,
        cache_write_tokens: 100,
        cache_write_1h_tokens: 500,
      })
    );

    assert.equal(corruptSplit, undefined);
  });
});

describe("ISS-5385: the same usage, three sites, three answers", () => {
  test("stored-wins, always-derive, and stored-only diverge on identical data", () => {
    const storedCost = 0.42;

    const siteOne = resolveTokenUsageCostUsd(
      usageRow({ cost_usd_estimated: storedCost })
    );
    const siteThree = priceBranchRows([
      branchRow({ storedCostUsd: storedCost }),
    ]);
    const siteFour = sumStoredBranchCost([
      branchRow({ storedCostUsd: storedCost }),
    ]);

    assert.equal(siteOne, storedCost);
    assert.equal(siteFour, storedCost);
    assert.ok(siteThree !== null);
    assert.notEqual(
      siteThree,
      siteOne,
      "the derive-always site disagrees with both stored-reading sites"
    );
  });

  test("with no stored cost the three split differently again", () => {
    const siteOne = resolveTokenUsageCostUsd(
      usageRow({ cost_usd_estimated: null })
    );
    const siteThree = priceBranchRows([branchRow({ storedCostUsd: null })]);
    const siteFour = sumStoredBranchCost([branchRow({ storedCostUsd: null })]);

    assert.ok(siteOne !== undefined);
    assert.ok(siteThree !== null);
    assert.equal(siteFour, null);
    assert.ok(
      Math.abs(siteThree - siteOne) < 1e-9,
      "both deriving sites agree when neither can read a stored cost"
    );
  });
});
