import assert from "node:assert/strict";
import { test } from "vitest";
import {
  allocateModelSpendBuckets,
  allocateRoundedUsdValues,
} from "../src/main/database/usd-allocation.js";

const GOOD_MODEL_SPEND_USD = 0.004;

test("ISS-7580: a non-numeric cell zeroes its own bucket and no other", () => {
  assert.deepEqual(
    allocateModelSpendBuckets([
      { model: "opus", value: GOOD_MODEL_SPEND_USD, total: 0.008 },
      { model: "sonnet", value: GOOD_MODEL_SPEND_USD, total: 0.008 },
      { model: "haiku", value: "n/a", total: 0.008 },
    ]),
    { opus: 0.01, sonnet: 0, haiku: 0 }
  );
});

test("ISS-7580: an unreadable window total falls back to the sanitized buckets", () => {
  assert.deepEqual(
    allocateModelSpendBuckets([
      {
        model: "opus",
        value: GOOD_MODEL_SPEND_USD,
        total: Number.POSITIVE_INFINITY,
      },
      {
        model: "sonnet",
        value: GOOD_MODEL_SPEND_USD,
        total: Number.POSITIVE_INFINITY,
      },
      {
        model: "haiku",
        value: Number.POSITIVE_INFINITY,
        total: Number.POSITIVE_INFINITY,
      },
    ]),
    { opus: 0.01, sonnet: 0, haiku: 0 }
  );
});

test("ISS-7580: a readable total is still the conservation target", () => {
  assert.deepEqual(
    allocateModelSpendBuckets([
      { model: "zeta", value: GOOD_MODEL_SPEND_USD, total: 0.03 },
      { model: "alpha", value: GOOD_MODEL_SPEND_USD, total: 0.03 },
    ]),
    { zeta: 0.01, alpha: 0.02 }
  );
  assert.deepEqual(
    allocateModelSpendBuckets([
      { model: "zeta", value: GOOD_MODEL_SPEND_USD, total: 0.03 },
      { model: "alpha", value: GOOD_MODEL_SPEND_USD, total: 0.03 },
    ]),
    allocateRoundedUsdValues(
      { zeta: GOOD_MODEL_SPEND_USD, alpha: GOOD_MODEL_SPEND_USD },
      0.03
    )
  );
});

test("ISS-7580: bigint and numeric-string cells allocate as their numbers", () => {
  assert.deepEqual(
    allocateModelSpendBuckets([
      { model: "opus", value: "1.25", total: 3n },
      { model: "sonnet", value: 1.75, total: 3n },
    ]),
    { opus: 1.25, sonnet: 1.75 }
  );
});

test("ISS-7580: no rows allocates nothing rather than an empty-total zero", () => {
  assert.deepEqual(allocateModelSpendBuckets([]), {});
});
