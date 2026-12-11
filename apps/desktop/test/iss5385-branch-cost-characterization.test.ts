import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  type BranchUsageRow,
  priceBranchRows,
  sumStoredBranchCost,
} from "../src/main/branch/branch-usage-projection.js";
import { estimateTokenCost } from "../src/shared/token-cost.js";

const TIERING_MODEL = "gpt-5.4";
const FLAT_MODEL = "claude-sonnet-4-6";
const OBSERVED_AT = new Date("2026-08-01T00:00:00Z");

function row(overrides: Partial<BranchUsageRow> = {}): BranchUsageRow {
  return {
    owner: "alice",
    model: FLAT_MODEL,
    inputTokens: 1000,
    outputTokens: 500,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    billingMode: "api",
    timestamp: OBSERVED_AT,
    ...overrides,
  };
}

describe("ISS-5385 site #3/#4: the same rows priced two ways", () => {
  test("gpt-5.4 is load-bearing: it is the fixture that can see a tier crossing at all", () => {
    const perRequest = 100_000;
    const requests = 4;

    const split = Array.from({ length: requests }, () =>
      estimateTokenCost({
        model: TIERING_MODEL,
        inputTokens: perRequest,
        outputTokens: 1000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        observedAt: OBSERVED_AT,
      })
    ).reduce((sum, estimate) => sum + (estimate?.costUsd ?? 0), 0);

    const aggregate = estimateTokenCost({
      model: TIERING_MODEL,
      inputTokens: perRequest * requests,
      outputTokens: 1000 * requests,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      observedAt: OBSERVED_AT,
    });

    assert.ok(aggregate, "the tiering fixture must price at all");
    assert.ok(
      aggregate.costUsd > split,
      "pricing one lifetime aggregate must cost MORE than the same tokens priced per request"
    );

    const flatSplit = Array.from({ length: requests }, () =>
      estimateTokenCost({
        model: FLAT_MODEL,
        inputTokens: perRequest,
        outputTokens: 1000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        observedAt: OBSERVED_AT,
      })
    ).reduce((sum, estimate) => sum + (estimate?.costUsd ?? 0), 0);
    const flatAggregate = estimateTokenCost({
      model: FLAT_MODEL,
      inputTokens: perRequest * requests,
      outputTokens: 1000 * requests,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      observedAt: OBSERVED_AT,
    });
    assert.ok(flatAggregate);
    assert.ok(
      Math.abs(flatAggregate.costUsd - flatSplit) < 1e-9,
      "the flat control must NOT distinguish per-request from aggregate pricing"
    );
  });

  test("priceBranchRows prices per row, so a split series costs less than one merged row", () => {
    const perRequest = 100_000;
    const split = priceBranchRows(
      Array.from({ length: 4 }, () =>
        row({
          model: TIERING_MODEL,
          inputTokens: perRequest,
          outputTokens: 1000,
        })
      )
    );
    const merged = priceBranchRows([
      row({
        model: TIERING_MODEL,
        inputTokens: perRequest * 4,
        outputTokens: 4000,
      }),
    ]);

    assert.ok(split !== null && merged !== null);
    assert.ok(
      merged > split,
      "merging rows before pricing crosses a tier no individual request crossed"
    );
  });

  test("the two functions still disagree on the same rows", () => {
    const rows = [
      row({ storedCostUsd: 0.01 }),
      row({ storedCostUsd: 0.01, owner: "bob" }),
    ];

    const stored = sumStoredBranchCost(rows);
    const derived = priceBranchRows(rows);

    assert.equal(stored, 0.02);
    assert.ok(derived !== null);
    assert.notEqual(
      derived,
      stored,
      "site #3 and site #4 return different totals for one row array"
    );
  });

  test("absent cost has two different spellings depending on which site you ask", () => {
    const neverPriced = [row({ storedCostUsd: null })];

    assert.equal(
      sumStoredBranchCost(neverPriced),
      null,
      "no captured cost anywhere -> null"
    );
    assert.ok(
      priceBranchRows(neverPriced) !== null,
      "the same rows re-derive to a real number"
    );
  });

  test("an unrecognised model name still gets real dollars — the fallback prices anything", () => {
    const unknown = priceBranchRows([
      row({ model: "definitely-not-a-model-xyz" }),
    ]);

    assert.ok(
      unknown !== null,
      "the fallback prices an unrecognised model name"
    );
    assert.ok(unknown > 0);
  });

  test("a model this repo registers as FREE is billed at Opus rates", () => {
    const free = priceBranchRows([row({ model: "big-pickle" })]);

    assert.ok(free !== null);
    assert.ok(
      free > 0,
      "a model registered at rate 0 is nonetheless billed by this engine"
    );
  });

  test("two distinct inputs reach the unpriced path: an empty model, and a corrupt TTL split", () => {
    assert.equal(priceBranchRows([row({ model: "" })]), null, "empty model");
    assert.equal(
      priceBranchRows([
        row({ cacheWriteTokens: 100, cacheWrite1hTokens: 500 }),
      ]),
      null,
      "1h subdivision larger than the bucket it subdivides — invalid_count"
    );
    assert.ok(
      priceBranchRows([row({ model: "definitely-not-a-model-xyz" })]) !== null,
      "a non-empty name with valid counts still prices via the fallback"
    );
  });

  test("a zero-token row returns 0, not null — a real $0, indistinguishable from unpriced", () => {
    const zeroTokens = priceBranchRows([
      row({
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      }),
    ]);

    assert.equal(
      zeroTokens,
      0,
      "a successfully-priced zero-token row yields 0, not null"
    );
  });

  test("sumStoredBranchCost silently drops unpriced rows from a mixed set", () => {
    const halfPriced = [
      row({ storedCostUsd: 0.1 }),
      row({ storedCostUsd: null, owner: "bob" }),
    ];

    assert.equal(sumStoredBranchCost(halfPriced), 0.1);
    assert.equal(
      sumStoredBranchCost([row({ storedCostUsd: 0.1 })]),
      0.1,
      "dropping the unpriced row entirely gives the identical total — the omission is invisible"
    );
  });

  test("both sites agree on the empty set, and agree to say null rather than $0", () => {
    assert.equal(priceBranchRows([]), null);
    assert.equal(sumStoredBranchCost([]), null);
  });
});
