import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { isolatedHarnessHomes } from "../helpers/isolated-harness-homes";
import {
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  gotoNavSettled,
  launchDesktopApp,
} from "./helpers/desktop-app";
import { seedClaudeTranscripts } from "./helpers/seed";

const SEEDED_SESSION_ID = "utility-worker-e2e-session";
const SEEDED_SLUG = "utility-worker-e2e";

test.describe("Historical import utility worker", () => {
  test("imports a seeded Claude transcript through the built app", async () => {
    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-history-worker-claude-")
    );
    seedClaudeTranscripts(
      claudeHome,
      [
        {
          sessionId: SEEDED_SESSION_ID,
          slug: SEEDED_SLUG,
          userText: "Seeded transcript for utility worker E2E.",
          assistantText: "Imported through the historical utility worker.",
        },
      ],
      "utility-worker-project"
    );

    const harnessHomesRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-history-worker-homes-")
    );
    const { page, pageErrors, cleanup } = await launchDesktopApp({
      userDataPrefix: "desktop-history-worker-e2e-",
      env: {
        ...isolatedHarnessHomes(harnessHomesRoot),
        CLAUDE_HOME: claudeHome,
      },
    });

    try {
      const dashboardPanel = await gotoNavSettled(page, "dashboard");
      await expect(
        dashboardPanel.getByRole("link", {
          name: `utility-worker-project (${SEEDED_SLUG})`,
          exact: true,
        })
      ).toBeVisible({ timeout: 30_000 });
      const sessionsPanel = await gotoNavSettled(page, "sessions");
      await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);

      await expect(
        sessionsPanel.getByRole("link", {
          name: `utility-worker-project (${SEEDED_SLUG})`,
          exact: true,
        })
      ).toBeVisible({ timeout: 30_000 });
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
      fs.rmSync(claudeHome, { recursive: true, force: true });
      fs.rmSync(harnessHomesRoot, { recursive: true, force: true });
    }
  });
});
