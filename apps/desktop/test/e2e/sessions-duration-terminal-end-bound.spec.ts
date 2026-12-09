import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { DetailsFieldId } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model.ts";
import {
  breadcrumbParentLink,
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  gotoNav,
  launchDesktopApp,
} from "./helpers/desktop-app";
import {
  type SessionListSeed,
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SESSION_ID = "iss-5182-terminal-end-bound";
const SESSION_NAME = "iss-5182 terminal end bound session";

const TRUE_SPAN_MS = 31 * 3_600_000 + 4 * 60_000 + 22_337;
const DRIFTED_SPAN_MS = 170 * 3_600_000 + 30 * 60_000 + 6397;

const STARTED_AT = new Date(
  Date.now() - DRIFTED_SPAN_MS - 3_600_000
).toISOString();
const ENDED_AT = new Date(Date.parse(STARTED_AT) + TRUE_SPAN_MS).toISOString();
const DRIFTED_ACTIVITY_AT = new Date(
  Date.parse(STARTED_AT) + DRIFTED_SPAN_MS
).toISOString();

const EXPECTED_DURATION = "31h 4m";
const INFLATED_DURATION = "170h 30m";
const MOUNT_TIMEOUT_MS = 30_000;

const SEEDED: SessionListSeed[] = [
  {
    at: STARTED_AT,
    endedAt: ENDED_AT,
    lastActivityAt: STARTED_AT,
    name: SESSION_NAME,
    sessionId: SESSION_ID,
    status: "inactive",
    traceMessageAt: DRIFTED_ACTIVITY_AT,
  },
];

test.describe("Sessions Duration is bounded by a terminal end (ISS-5182)", () => {
  test("post-terminal activity drift reaches neither the list cell nor the detail row", async () => {
    test.setTimeout(180_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-terminal-end-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-terminal-end-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-terminal-end-udd-")
    );

    try {
      const first = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await waitForBranchesSchema(userDataDir);
      } finally {
        await first.cleanup();
      }

      await seedSessionsList(userDataDir, SEEDED);

      const { page, pageErrors, cleanup } = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });

      try {
        await gotoNav(page, "sessions");
        await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);

        const rowLink = page.getByRole("link", { name: SESSION_NAME });
        await expect(rowLink).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        const listDuration = page
          .locator('[role="row"]')
          .filter({ has: rowLink })
          .locator('[data-column-id="duration"]');

        await expect(listDuration).toHaveText(EXPECTED_DURATION, {
          timeout: MOUNT_TIMEOUT_MS,
        });
        await expect(listDuration).not.toHaveText(INFLATED_DURATION);

        await rowLink.click();
        await expect(breadcrumbParentLink(page, "Sessions")).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });

        await page.getByRole("tab", { exact: true, name: "Details" }).click();
        const durationRow = page
          .getByRole("tabpanel", { exact: true, name: "Details" })
          .locator(`[data-details-field="${DetailsFieldId.Duration}"]`);

        await expect(durationRow).toContainText(EXPECTED_DURATION, {
          timeout: MOUNT_TIMEOUT_MS,
        });
        await expect(durationRow).not.toContainText(INFLATED_DURATION);

        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      fs.rmSync(claudeHome, { force: true, recursive: true });
      fs.rmSync(codexHome, { force: true, recursive: true });
      fs.rmSync(userDataDir, { force: true, recursive: true });
    }
  });
});
