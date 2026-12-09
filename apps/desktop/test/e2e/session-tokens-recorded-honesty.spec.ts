import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { DetailsFieldId } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model.ts";
import {
  openSessionDetailsTab,
  sessionDetailsDerivedValue,
  sessionDetailsRow,
} from "../../../../e2e/helpers/session-details-tab";
import {
  gotoHash,
  launchDesktopApp,
  seedDesktopFeatureFlags,
} from "./helpers/desktop-app";
import {
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SESSION_ID = "iss-5637-unrecorded-tokens-session";
const SESSION_NAME = "ISS-5637 unrecorded tokens session";

const SESSION_TITLE_SELECTOR = ".sd3-head h1";
const MOUNT_TIMEOUT_MS = 30_000;

/**
 * Any digit on an unrecorded counter is the fabrication itself: a
 * measured-looking count on a session where nothing was ever counted.
 */
const ANY_DIGIT = /\d/;

const UNRECORDED_SENTENCE = "Token counts were not recorded for this session";

test.describe("session detail reports unrecorded token counts honestly", () => {
  test("a session with no token usage dashes the Tokens rows instead of printing zeros", async () => {
    test.setTimeout(180_000);

    await withSeededSession(
      { flagOn: true, prefix: "desktop-tokens-honesty-on" },
      async (page) => {
        const details = await openSessionDetailsTab(page);
        for (const field of TOKEN_FIELDS) {
          const value = sessionDetailsDerivedValue(details, field);
          await expect(value).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
          // The corrected rendered state — the bug was visual, so this pins
          // the dash itself and not merely the absence of the zeros.
          await expect(
            value.locator('[data-slot="grid-empty-value"]')
          ).toBeVisible();
          // The defect: zeros asserted as measurements.
          await expect(value).not.toContainText(ANY_DIGIT);
          // …and the reason is reachable as text rather than as a bare glyph.
          await expect(value).toContainText(UNRECORDED_SENTENCE);
        }

        // The row these were contradicting, on the SAME rendered tab: one
        // session, one verdict about whether its tokens were recorded. A
        // literal dash, not the `grid-empty-value` slot the token rows use:
        // `deriveSessionCostLabel`'s `formatCostLabel` returns the "—" STRING
        // for every non-Available branch. The shared `hasRecordedTokenUsage`
        // predicate ties the two together, not a shared component.
        const cost = sessionDetailsRow(details, DetailsFieldId.Cost);
        await expect(cost).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(cost).toContainText("—");
        await expect(cost).not.toContainText(ANY_DIGIT);
      }
    );
  });
});

const TOKEN_FIELDS = [
  DetailsFieldId.InputTokens,
  DetailsFieldId.OutputTokens,
  DetailsFieldId.CacheReadTokens,
  DetailsFieldId.CacheWriteTokens,
] as const;

async function withSeededSession(
  { flagOn, prefix }: { flagOn: boolean; prefix: string },
  run: (page: Page) => Promise<void>
): Promise<void> {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), `${prefix}-claude-`)
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`));
  const seedGate = (dir: string) => {
    if (flagOn) {
      seedDesktopFeatureFlags(dir, {});
    }
  };
  const env = { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome };

  try {
    const first = await launchDesktopApp({
      beforeLaunch: seedGate,
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await waitForBranchesSchema(userDataDir);
    } finally {
      await first.cleanup();
    }

    await seedSessionsList(userDataDir, [
      { name: SESSION_NAME, sessionId: SESSION_ID },
    ]);

    const { page, pageErrors, cleanup } = await launchDesktopApp({
      beforeLaunch: seedGate,
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await gotoHash(page, `/sessions/${SESSION_ID}`);
      await expect(page.locator(SESSION_TITLE_SELECTOR)).toHaveText(
        SESSION_NAME,
        { timeout: MOUNT_TIMEOUT_MS }
      );
      await run(page);

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
}
