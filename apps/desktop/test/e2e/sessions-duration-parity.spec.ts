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

const SESSION_ID = "iss-5131-duration-parity";
const SESSION_NAME = "iss-5131 duration parity session";

const TRUE_SPAN_MS = 3 * 60 * 60 * 1000 + 33 * 60 * 1000;
const INFLATED_SPAN_MS = 4 * 60 * 60 * 1000 + 54 * 60 * 1000;

const STARTED_AT = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
const ENDED_AT = new Date(Date.parse(STARTED_AT) + TRUE_SPAN_MS).toISOString();
const SYNC_ACTIVITY_AT = new Date(
  Date.parse(STARTED_AT) + INFLATED_SPAN_MS
).toISOString();

const EXPECTED_DURATION = "3h 33m";
const INFLATED_DURATION = "4h 54m";

const AXIS_SPAN_PREFIX = "calendar span";
const AXIS_SPAN_SELECTOR = ".sd3-act-span";
const AXIS_TITLE_RE = /Calendar time/;

const SEEDED: SessionListSeed[] = [
  {
    at: STARTED_AT,
    endedAt: ENDED_AT,
    lastActivityAt: SYNC_ACTIVITY_AT,
    name: SESSION_NAME,
    sessionId: SESSION_ID,
    status: "inactive",
    traceMessageAt: SYNC_ACTIVITY_AT,
  },
];

test.describe("Sessions Duration parity (ISS-5131)", () => {
  test("list cell and detail row both measure the session to its own ended_at", async () => {
    test.setTimeout(180_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-duration-parity-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-duration-parity-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-duration-parity-udd-")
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
        await expect(rowLink).toBeVisible({ timeout: 30_000 });

        const listDuration = page
          .locator('[role="row"]')
          .filter({ has: rowLink })
          .locator('[data-column-id="duration"]');

        await expect(listDuration).toHaveText(EXPECTED_DURATION, {
          timeout: 30_000,
        });
        await expect(listDuration).not.toHaveText(INFLATED_DURATION);

        await rowLink.click();
        await expect(breadcrumbParentLink(page, "Sessions")).toBeVisible({
          timeout: 30_000,
        });

        await page.getByRole("tab", { exact: true, name: "Details" }).click();
        const durationRow = page
          .getByRole("tabpanel", { exact: true, name: "Details" })
          .locator(`[data-details-field="${DetailsFieldId.Duration}"]`);

        await expect(durationRow).toContainText(EXPECTED_DURATION, {
          timeout: 30_000,
        });
        await expect(durationRow).not.toContainText(INFLATED_DURATION);

        await page.getByRole("tab", { exact: true, name: "Session" }).click();
        const axisSpan = page.locator(AXIS_SPAN_SELECTOR);
        if ((await axisSpan.count()) > 0) {
          await expect(axisSpan.first()).toContainText(AXIS_SPAN_PREFIX, {
            timeout: 30_000,
          });
          await expect(axisSpan.first()).toHaveAttribute(
            "title",
            AXIS_TITLE_RE
          );
        }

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
