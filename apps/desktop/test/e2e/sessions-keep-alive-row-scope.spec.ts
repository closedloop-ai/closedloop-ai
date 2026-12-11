import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { isolatedHarnessHomes } from "../helpers/isolated-harness-homes";
import {
  gotoNavSettled,
  launchDesktopApp,
  widenToAllTime,
} from "./helpers/desktop-app";
import { type SeedSession, seedClaudeTranscripts } from "./helpers/seed";
import {
  SEEDED_SESSION_GATE_TIMEOUT_MS,
  waitForSeededSession,
} from "./helpers/seeded-session-readiness";

const SEEDED: SeedSession = {
  sessionId: "sessions-keep-alive-scope",
  slug: "sessions-keep-alive-scope",
};

const ROW_VISIBLE_TIMEOUT_MS = 25_000;
const NAV_SETTLE_TIMEOUT_MS = 15_000;

const SETTLED_ASSERTION_TIMEOUT_MS = 5000;

const UNBUDGETED_STEPS_ALLOWANCE_MS = 90_000;
const SPEC_TIMEOUT_MS =
  2 * NAV_SETTLE_TIMEOUT_MS +
  SEEDED_SESSION_GATE_TIMEOUT_MS +
  2 * ROW_VISIBLE_TIMEOUT_MS +
  3 * SETTLED_ASSERTION_TIMEOUT_MS +
  UNBUDGETED_STEPS_ALLOWANCE_MS;

const rowLinkSelector = `a[href="#/sessions/${SEEDED.sessionId}"]`;

test.describe("Sessions row locators and keep-alive", () => {
  test("a parked Dashboard copy cannot answer a Sessions row query", async () => {
    test.setTimeout(SPEC_TIMEOUT_MS);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-keepalive-claude-")
    );
    const harnessHomesRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-keepalive-homes-")
    );
    seedClaudeTranscripts(claudeHome, [SEEDED]);

    const { page, cleanup } = await launchDesktopApp({
      userDataPrefix: "desktop-keepalive-e2e-",
      env: {
        ...isolatedHarnessHomes(harnessHomesRoot),
        CLAUDE_HOME: claudeHome,
      },
    });

    try {
      const dashboardPanel = await gotoNavSettled(
        page,
        "dashboard",
        NAV_SETTLE_TIMEOUT_MS
      );
      await widenToAllTime(page);
      await waitForSeededSession(page, SEEDED.sessionId);
      await expect(dashboardPanel.locator(rowLinkSelector).first()).toBeVisible(
        {
          timeout: ROW_VISIBLE_TIMEOUT_MS,
        }
      );

      const sessionsPanel = await gotoNavSettled(
        page,
        "sessions",
        NAV_SETTLE_TIMEOUT_MS
      );
      await expect(sessionsPanel.locator(rowLinkSelector).first()).toBeVisible({
        timeout: ROW_VISIBLE_TIMEOUT_MS,
      });

      await expect(sessionsPanel.locator(rowLinkSelector)).toHaveCount(1, {
        timeout: SETTLED_ASSERTION_TIMEOUT_MS,
      });

      await expect(page.locator(rowLinkSelector)).toHaveCount(2, {
        timeout: SETTLED_ASSERTION_TIMEOUT_MS,
      });
      await expect(page.locator(rowLinkSelector).first()).not.toBeVisible({
        timeout: SETTLED_ASSERTION_TIMEOUT_MS,
      });
    } finally {
      await cleanup();
      fs.rmSync(claudeHome, { recursive: true, force: true });
      fs.rmSync(harnessHomesRoot, { recursive: true, force: true });
    }
  });
});
