import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { isolatedHarnessHomes } from "../helpers/isolated-harness-homes";
import {
  activeNavPanel,
  breadcrumbParentLink,
  gotoNav,
  launchDesktopApp,
  widenToAllTime,
} from "./helpers/desktop-app";
import { type SeedSession, seedClaudeTranscripts } from "./helpers/seed";
import {
  SEEDED_SESSION_GATE_TIMEOUT_MS,
  waitForSeededSession,
} from "./helpers/seeded-session-readiness";

const SEEDED: SeedSession[] = [
  { sessionId: "sessions-e2e-alpha", slug: "sessions-e2e-alpha" },
  { sessionId: "sessions-e2e-bravo", slug: "sessions-e2e-bravo" },
  { sessionId: "sessions-e2e-charlie", slug: "sessions-e2e-charlie" },
];

const ROW_VISIBLE_TIMEOUT_MS = 25_000;
const NAV_TIMEOUT_MS = 15_000;

const UNBUDGETED_STEPS_ALLOWANCE_MS = 90_000;

const SPEC_TIMEOUT_MS =
  SEEDED.length * SEEDED_SESSION_GATE_TIMEOUT_MS +
  SEEDED.length * ROW_VISIBLE_TIMEOUT_MS +
  2 * NAV_TIMEOUT_MS +
  UNBUDGETED_STEPS_ALLOWANCE_MS;

test.describe("Sessions flow", () => {
  test("seeded sessions list, open detail, and navigate back", async () => {
    test.setTimeout(SPEC_TIMEOUT_MS);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-sessions-claude-")
    );
    const harnessHomesRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-sessions-homes-")
    );
    seedClaudeTranscripts(claudeHome, SEEDED);

    const { page, pageErrors, cleanup } = await launchDesktopApp({
      userDataPrefix: "desktop-sessions-e2e-",
      env: {
        ...isolatedHarnessHomes(harnessHomesRoot),
        CLAUDE_HOME: claudeHome,
      },
    });

    try {
      await gotoNav(page, "sessions");
      const sessionsPanel = activeNavPanel(page, "sessions");
      await widenToAllTime(page);

      for (const session of SEEDED) {
        await waitForSeededSession(page, session.sessionId);
      }

      for (const session of SEEDED) {
        await expect(sessionsPanel.getByText(session.slug).first()).toBeVisible(
          {
            timeout: ROW_VISIBLE_TIMEOUT_MS,
          }
        );
      }

      await sessionsPanel.getByText(SEEDED[0].slug).first().click();

      const backLink = breadcrumbParentLink(page, "Sessions");
      await expect(backLink).toBeVisible({ timeout: NAV_TIMEOUT_MS });

      await backLink.click();
      await expect(backLink).toHaveCount(0, { timeout: NAV_TIMEOUT_MS });
      await expect(
        sessionsPanel.getByText(SEEDED[0].slug).first()
      ).toBeVisible();

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
      fs.rmSync(claudeHome, { recursive: true, force: true });
      fs.rmSync(harnessHomesRoot, { recursive: true, force: true });
    }
  });
});
