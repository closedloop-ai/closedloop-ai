import assert from "node:assert/strict";
import { test } from "vitest";
import { classifyStorageExhaustionHealth } from "../src/main/database/storage-exhaustion-integrity.js";
import type { StoreIntegrityIssue } from "../src/main/telemetry/telemetry-protocol.js";
import { StorageExhaustionReason } from "../src/shared/storage-exhaustion.js";

test("a still-active latch remains unhealthy after its failure count is consumed", () => {
  const issues: StoreIntegrityIssue[] = [];

  classifyStorageExhaustionHealth(
    {
      failures: 0,
      lastReason: StorageExhaustionReason.Enospc,
      active: true,
    },
    issues
  );

  assert.deepEqual(issues, [
    {
      check: "storage_exhaustion",
      category: "storage_exhausted",
      object: StorageExhaustionReason.Enospc,
      objectType: "unknown",
    },
  ]);
});

test("a settled tally with no failures reports nothing", () => {
  const issues: StoreIntegrityIssue[] = [];

  classifyStorageExhaustionHealth(
    { failures: 0, lastReason: null, active: false },
    issues
  );

  assert.deepEqual(
    issues,
    [],
    "the early return is what keeps a healthy store off the integrity event"
  );
});
