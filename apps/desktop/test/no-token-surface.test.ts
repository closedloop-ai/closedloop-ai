import assert from "node:assert/strict";
import path from "node:path";
import { test } from "vitest";
import {
  collectTokenSurfaceMatches,
  DESKTOP_SOURCE_SCAN_ROOTS,
} from "./support/token-surface-scan.js";

const repoRoot = path.resolve(import.meta.dirname, "../../..");

test("Electron package and source surfaces contain no direct PostHog token/client contract", () => {
  const matches: string[] = [];
  for (const relativePath of DESKTOP_SOURCE_SCAN_ROOTS) {
    collectTokenSurfaceMatches(
      path.join(repoRoot, relativePath),
      relativePath,
      matches
    );
  }
  assert.deepEqual(matches, []);
});
