// @vitest-environment node
// ISS-13182: the flag keys a `// Preview: <flag key> is off in production`
import path from "node:path";
import { ARTIFACT_BULK_ACTION_BAR_FLAG_KEY } from "@repo/api/src/types/artifact-bulk-action-bar-flag";
import { describe, expect, it } from "vitest";
import {
  createInMemorySource,
  scanFlagKeys,
  WEB_FLAG_SOURCE_ROOTS,
} from "../../../scripts/lint/posthog-flag-registration-scan";
import {
  definedFlagKeys,
  previewReasons,
} from "../scripts/story-rules-preview.mjs";
import { parseSource } from "../scripts/story-rules-scan.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");

const REAL_SCAN_TIMEOUT_MS = 60_000;

describe("the flag keys a preview reason may name", () => {
  it("are the keys the canonical PostHog flag scan finds, deduplicated, over the web roots", () => {
    const tree = createInMemorySource({
      "packages/api/src/types/alpha-flag.ts":
        'export const ALPHA_FLAG_KEY = "alpha" as const;',
      "packages/app/shared/lib/feature-flags.ts": [
        'import { ALPHA_FLAG_KEY } from "@repo/api/src/types/alpha-flag";',
        "export const ALPHA_FEATURE_FLAG_KEY = ALPHA_FLAG_KEY;",
        'export const BETA_FEATURE_FLAG_KEY = "beta";',
      ].join("\n"),
    });
    const requested: unknown[][] = [];
    const keys = definedFlagKeys("synthetic-root", (...args: unknown[]) => {
      requested.push(args);
      return tree;
    });
    const canonical = scanFlagKeys(tree).declarations.map(
      (declaration) => declaration.key
    );
    expect(canonical.length).toBeGreaterThan(0);
    expect([...keys].sort()).toEqual([...new Set(canonical)].sort());
    expect(requested).toEqual([["synthetic-root", WEB_FLAG_SOURCE_ROOTS]]);
  });

  it(
    "include the flag that gates the artifact bulk action bar, found by the real scan of the working tree, and are returned as a copy per call",
    () => {
      const keys = definedFlagKeys(repoRoot);
      expect(keys.has(ARTIFACT_BULK_ACTION_BAR_FLAG_KEY)).toBe(true);

      keys.delete(ARTIFACT_BULK_ACTION_BAR_FLAG_KEY);
      const again = definedFlagKeys(repoRoot);
      expect(again).not.toBe(keys);
      expect(again.has(ARTIFACT_BULK_ACTION_BAR_FLAG_KEY)).toBe(true);
    },
    REAL_SCAN_TIMEOUT_MS
  );
});

describe("the recorded preview reason", () => {
  it("reads a line or block comment between top-level statements, with its line", () => {
    expect(
      previewReasons(
        parseSource(
          "a.stories.tsx",
          [
            'import { x } from "./x";',
            "// Preview: a-flag is off in production. More words.",
            "const meta = {};",
            "/* Preview: `b-flag` is off in production */",
            "export default meta;",
          ].join("\n")
        )
      )
    ).toEqual([
      { key: "a-flag", line: 2 },
      { key: "b-flag", line: 4 },
    ]);
  });
});
