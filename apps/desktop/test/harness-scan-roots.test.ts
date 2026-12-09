import assert from "node:assert/strict";
import { Harness, HarnessValues } from "@repo/lib/harness/types";
import { afterEach, describe, test } from "vitest";
import { publishDesktopMainFeatureFlagAssignmentStore } from "../src/main/auth/desktop-feature-flag-assignment.js";
import { harnessScanRoots } from "../src/main/collectors/engine/harness-scan-roots.js";
import { enableGrokSessionCollection } from "./grok-session-fixtures.js";

afterEach(() => {
  publishDesktopMainFeatureFlagAssignmentStore(null);
});

describe("harnessScanRoots", () => {
  test("covers every harness so none silently escapes the probe", () => {
    const covered = new Set(harnessScanRoots().map((entry) => entry.harness));
    for (const harness of HarnessValues) {
      assert.ok(
        covered.has(harness),
        `harness not covered by the file-access probe: ${harness}`
      );
    }
    assert.equal(covered.size, HarnessValues.length);
  });

  test("every harness resolves at least one scan root", async () => {
    await enableGrokSessionCollection();
    for (const { harness, roots } of harnessScanRoots()) {
      assert.ok(roots.length > 0, `harness has no scan roots: ${harness}`);
    }
  });

  test("skips harnesses the enabled predicate rejects", () => {
    const roots = harnessScanRoots((harness) => harness !== Harness.Copilot);
    const covered = new Set(roots.map((entry) => entry.harness));

    assert.ok(
      !covered.has(Harness.Copilot),
      "a disabled harness must be skipped by the probe"
    );
    assert.equal(covered.size, HarnessValues.length - 1);
  });
});
