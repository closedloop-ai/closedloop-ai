import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "vitest";
import { collectTokenSurfaceMatches } from "./support/token-surface-scan.js";

const repoRoot = path.resolve(import.meta.dirname, "../../..");

const DESKTOP_DIST = "apps/desktop/dist";

const PACKAGED_ASAR =
  "apps/desktop/dist-dmg/mac-universal/Closedloop.app/Contents/Resources/app.asar";

test("built Electron bundle contains no direct PostHog token/client contract", () => {
  const distPath = path.join(repoRoot, DESKTOP_DIST);
  assert.ok(
    existsSync(distPath),
    `${DESKTOP_DIST} is missing, so this scan would read nothing. Run this suite only after \`pnpm --filter desktop run build\` — in CI that is the \`desktop-build\` job, after its \`Build desktop\` step.`
  );

  const matches: string[] = [];
  collectTokenSurfaceMatches(distPath, DESKTOP_DIST, matches);

  const asarPath = path.join(repoRoot, PACKAGED_ASAR);
  if (existsSync(asarPath)) {
    collectTokenSurfaceMatches(asarPath, PACKAGED_ASAR, matches);
  }

  assert.deepEqual(matches, []);
});
