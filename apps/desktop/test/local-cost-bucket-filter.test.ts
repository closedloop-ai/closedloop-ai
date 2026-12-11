import assert from "node:assert/strict";
import {
  SESSION_UNKNOWN_COST_BUCKET_ID,
  type SessionSubstantiveCounts,
} from "@repo/api/src/agent-session-filters";
import { describe, test } from "vitest";
import { matchesLocalCostBucketFilter } from "../src/main/session/local-cost-bucket-filter.js";

const WORKED: SessionSubstantiveCounts = { turns: 3 };
const NO_WORK: SessionSubstantiveCounts = {
  turns: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  toolUseCount: 0,
};

describe("matchesLocalCostBucketFilter", () => {
  test("matches a priced session against a selected bucket (OR within dimension)", () => {
    assert.equal(
      matchesLocalCostBucketFilter(75, "api", WORKED, ["from_50"]),
      true
    );
    assert.equal(
      matchesLocalCostBucketFilter(75, "api", WORKED, ["under_1"]),
      false
    );
    assert.equal(
      matchesLocalCostBucketFilter(0.25, "api", WORKED, ["under_1", "from_50"]),
      true
    );
  });

  test("normalizes sub-cent float drift to the cloud Decimal boundary", () => {
    assert.equal(
      matchesLocalCostBucketFilter(0.999_999_999_999_999_8, "api", WORKED, [
        "under_1",
      ]),
      true
    );
    assert.equal(
      matchesLocalCostBucketFilter(0.999_999_999_999_999_8, "api", WORKED, [
        "from_1_to_10",
      ]),
      false
    );
  });

  test("excludes an UNKNOWN cost (renders —) from every numeric bucket (FEA-4294)", () => {
    assert.equal(
      matchesLocalCostBucketFilter(0, "api", WORKED, ["under_1"]),
      false
    );
    assert.equal(
      matchesLocalCostBucketFilter(0, null, WORKED, ["under_1"]),
      false
    );
    assert.equal(
      matchesLocalCostBucketFilter(0, "unknown", WORKED, ["under_1"]),
      false
    );
  });

  test("includes a WORKED $0 subscription session (shows a $ figure) in ≤ $1", () => {
    assert.equal(
      matchesLocalCostBucketFilter(0, "max_20x", WORKED, ["under_1"]),
      true
    );
    assert.equal(
      matchesLocalCostBucketFilter(0, "pro", WORKED, ["under_1"]),
      true
    );
  });

  test("ISS-4481: a NO-WORK $0 subscription session renders — , not in any numeric bucket", () => {
    assert.equal(
      matchesLocalCostBucketFilter(0, "max_20x", NO_WORK, ["under_1"]),
      false
    );
    assert.equal(
      matchesLocalCostBucketFilter(0, "max_20x", NO_WORK, [
        SESSION_UNKNOWN_COST_BUCKET_ID,
      ]),
      true
    );
  });

  test("ISS-4481 (whitlockk): a raw sub-cent priced cost that displays $0.00 is KNOWN, not Unknown", () => {
    const raw = 0.000_000_4;
    assert.equal(
      matchesLocalCostBucketFilter(raw, "api", WORKED, [
        SESSION_UNKNOWN_COST_BUCKET_ID,
      ]),
      false
    );
    assert.equal(
      matchesLocalCostBucketFilter(raw, "api", WORKED, ["under_1"]),
      true
    );
  });

  test("ISS-4481: the Unknown option matches EXACTLY the — rows, and only those", () => {
    const unknown = [SESSION_UNKNOWN_COST_BUCKET_ID];
    assert.equal(matchesLocalCostBucketFilter(0, "api", WORKED, unknown), true);
    assert.equal(matchesLocalCostBucketFilter(0, null, WORKED, unknown), true);
    assert.equal(
      matchesLocalCostBucketFilter(0, "max_20x", NO_WORK, unknown),
      true
    );
    assert.equal(
      matchesLocalCostBucketFilter(12.34, "api", WORKED, unknown),
      false
    );
    assert.equal(
      matchesLocalCostBucketFilter(0, "max_20x", WORKED, unknown),
      false
    );
    assert.equal(
      matchesLocalCostBucketFilter(0, "pro", WORKED, unknown),
      false
    );
  });

  test("ISS-4481: Unknown does not overlap a numeric bucket for the same row", () => {
    const unknown = [SESSION_UNKNOWN_COST_BUCKET_ID];
    assert.equal(matchesLocalCostBucketFilter(0, "api", WORKED, unknown), true);
    assert.equal(
      matchesLocalCostBucketFilter(0, "api", WORKED, ["under_1"]),
      false
    );
    assert.equal(
      matchesLocalCostBucketFilter(0.5, "api", WORKED, unknown),
      false
    );
    assert.equal(
      matchesLocalCostBucketFilter(0.5, "api", WORKED, ["under_1"]),
      true
    );
  });

  test("ISS-4481: Unknown composes OR-within with a numeric bucket", () => {
    const selection = [SESSION_UNKNOWN_COST_BUCKET_ID, "from_50"];
    assert.equal(
      matchesLocalCostBucketFilter(0, "api", WORKED, selection),
      true
    );
    assert.equal(
      matchesLocalCostBucketFilter(75, "api", WORKED, selection),
      true
    );
    assert.equal(
      matchesLocalCostBucketFilter(5, "api", WORKED, selection),
      false
    );
  });
});
