import { expect, type Locator, test } from "@playwright/test";
import { groupSectionHeader } from "../../../../e2e/helpers/group-sections.ts";
import { ARTIFACT_STATUS_DETAIL } from "../../../../packages/api/src/types/artifact-status.ts";
import {
  ARTIFACT_STATUS_DETAIL_LABELS,
  UNKNOWN_ARTIFACT_STATUS_DISPLAY,
} from "../../../../packages/api/src/types/artifact-status-display.ts";
import { SESSION_STATUS } from "../../../../packages/api/src/types/session-status.ts";
import { SESSION_STATUS_LABELS } from "../../../../packages/api/src/types/session-status-display.ts";
import {
  mapInactiveLinuxCiWindow,
  selectInactiveLinuxCiMapping,
} from "./helpers/inactive-linux-ci-window";
import type { SessionListSeed } from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./helpers/seeded-sessions-list";
import { withSeededSessionsV2List } from "./helpers/seeded-sessions-v2-list";

const AGENTS_SURFACE_HONESTY_FLAG_KEY = "agents-surface-honesty";
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

test("shows champion status evidence and groups by it on both axes", async () => {
  test.setTimeout(300_000);
  const now = Date.now();
  const ago = (duration: number) => new Date(now - duration).toISOString();
  const sessions: SessionListSeed[] = [
    {
      name: "Status completed",
      sessionId: "iss-10422-status-completed",
      status: SESSION_STATUS.INACTIVE,
    },
    {
      name: "Status failed",
      sessionId: "iss-10422-status-failed",
      status: SESSION_STATUS.ERROR,
    },
    {
      awaitingInputSince: ago(30 * MINUTE_MS),
      endedAt: null,
      lastActivityAt: ago(30 * MINUTE_MS),
      name: "Status waiting",
      sessionId: "iss-10422-status-waiting",
      status: SESSION_STATUS.ACTIVE,
      updatedAt: ago(20 * MINUTE_MS),
    },
    {
      activityEventAt: ago(30 * HOUR_MS),
      at: ago(36 * HOUR_MS),
      endedAt: null,
      lastActivityAt: ago(30 * HOUR_MS),
      name: "Status stale",
      sessionId: "iss-10422-status-stale",
      status: SESSION_STATUS.ACTIVE,
      updatedAt: ago(20 * MINUTE_MS),
    },
    {
      name: "Status future",
      sessionId: "iss-10422-status-future",
      status: "future-session-status",
    },
  ];
  const dirs = makeSeededSessionsDirs("desktop-universal-artifact-status");
  try {
    await withSeededSessionsV2List(
      dirs,
      {
        featureFlags: {
          [AGENTS_SURFACE_HONESTY_FLAG_KEY]: true,
        },
        readyRowName: "Status completed",
        sessions,
      },
      async (page, panel, app) => {
        await page.clock.setFixedTime(now);
        await expect(statusCell(panel, "Status completed")).toContainText(
          "Completed"
        );
        await expect(statusCell(panel, "Status failed")).toContainText(
          "Failed"
        );
        await expect(statusCell(panel, "Status waiting")).toContainText(
          "Running"
        );
        await expect(
          statusCell(panel, "Status waiting").getByRole("button", {
            name: "Waiting",
          })
        ).toHaveCount(0);
        await expect(statusCell(panel, "Status stale")).toContainText(
          "Running"
        );
        await expect(
          statusCell(panel, "Status stale").getByRole("button", {
            name: "Stale",
          })
        ).toHaveCount(0);
        await expect(statusCell(panel, "Status future")).toContainText(
          "Running"
        );
        await expect(
          statusCell(panel, "Status future").getByTitle(
            UNKNOWN_ARTIFACT_STATUS_DISPLAY.tooltip
          )
        ).toHaveCount(0);

        await mapInactiveLinuxCiWindow(
          app,
          page,
          selectInactiveLinuxCiMapping(
            { platform: process.platform, env: process.env },
            true
          )
        );

        await panel.getByRole("button", { name: "Group", exact: true }).click();
        await page
          .getByRole("combobox", { name: "Primary grouping field" })
          .click();
        await page.getByRole("option", { name: "Status", exact: true }).click();
        await page.keyboard.press("Escape");
        await expect(groupSectionHeader(panel, COMPLETED_BAND)).toBeVisible();
        await expect(groupSectionHeader(panel, FAILED_BAND)).toBeVisible();
        await expect(
          panel.getByText(SESSION_STATUS_LABELS[SESSION_STATUS.INACTIVE], {
            exact: true,
          })
        ).toHaveCount(0);

        await panel
          .getByRole("button", { name: "Groups: 1", exact: true })
          .click();
        await page
          .getByRole("combobox", { name: "Primary grouping field" })
          .click();
        await page
          .getByRole("option", { name: "Harness", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Add subgroup", exact: true })
          .click();
        await page
          .getByRole("menuitem", { name: "Status", exact: true })
          .click();
        await page.keyboard.press("Escape");
        await expect(
          panel.getByRole("button", { name: "Groups: 2", exact: true })
        ).toBeVisible();
        const harnessGroup = parentGroup(panel, "Unspecified");
        const completedGroup = groupSectionHeader(harnessGroup, COMPLETED_BAND);
        await expect(harnessGroup).toBeVisible();
        await expect(completedGroup).toBeVisible();
        await expect(
          groupSectionHeader(harnessGroup, FAILED_BAND)
        ).toBeVisible();
        await completedGroup.click();
        await expect(
          panel.getByRole("link", { name: "Status completed", exact: true })
        ).toHaveCount(0);
        await expect(
          panel.getByRole("link", { name: "Status failed", exact: true })
        ).toBeVisible();
      }
    );
  } finally {
    cleanupSeededSessionsDirs(dirs);
  }
});

function statusCell(panel: Locator, rowName: string): Locator {
  return panel
    .getByRole("link", { exact: true, name: rowName })
    .locator("xpath=ancestor::*[@role='row'][1]")
    .locator('[data-column-id="status"]');
}

function parentGroup(panel: Locator, label: string): Locator {
  return groupSectionHeader(panel, label).locator(
    "xpath=ancestor::*[(@role='rowgroup' or @role='presentation') and .//*[@role='rowgroup']][1]"
  );
}

const COMPLETED_BAND =
  ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionCompleted];
const FAILED_BAND =
  ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionFailed];
