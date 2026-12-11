import { expect, type Locator, test } from "@playwright/test";
import {
  SESSIONS_COLUMN_SPECS,
  SESSIONS_TAGS_COLUMN_ID,
} from "@repo/app/agents/lib/sessions-table-columns.ts";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import { seedAuthenticatedDesktopSession } from "./helpers/branch-details-authenticated-cloud";
import {
  drainedCloudReadReadiness,
  gotoNavSettled,
} from "./helpers/desktop-app";
import { mergeE2eFeatureFlagAssignment } from "./helpers/e2e-feature-flag-assignment-seed";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./helpers/seeded-sessions-list";
import {
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
} from "./helpers/session-detail-authenticated-cloud";
import {
  CLOUD_TAG,
  CUSTOM_FIELD_COLUMN_ID,
  CUSTOM_FIELD_NAME,
  CUSTOM_FIELD_VALUE,
  LIST_SESSION_NAME,
  sessionsListTagsCustomFieldsCloudRoutes,
} from "./helpers/sessions-list-tags-custom-fields-cloud";

const ARM_TIMEOUT_MS = 240_000;
const MOUNT_TIMEOUT_MS = 30_000;
const SESSIONS_NAV_ID = "sessions";
const TAGS_COLUMN_LABEL = sessionsColumnLabel(SESSIONS_TAGS_COLUMN_ID);

test("Signed in, the Sessions list renders Tags and custom-field columns and honours a View-menu toggle", async () => {
  test.setTimeout(ARM_TIMEOUT_MS);
  const cloud = sessionsListTagsCustomFieldsCloudRoutes();
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: cloud.route,
  });
  const dirs = makeSeededSessionsDirs("iss-12455-tags-custom-fields");

  try {
    const seedLaunch = await launchAuthenticatedDesktopApp({
      env: { CLAUDE_HOME: dirs.claudeHome, CODEX_HOME: dirs.codexHome },
      userDataDir: dirs.userDataDir,
    });
    try {
      await waitForBranchesSchema(dirs.userDataDir);
      await seedAuthenticatedDesktopSession(seedLaunch.app, dirs.userDataDir);
    } finally {
      await seedLaunch.cleanup();
    }

    const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp({
      beforeLaunch: (userDataDir) => {
        seedCloudSessionDetailProfile(userDataDir, server.origin, {});
        mergeE2eFeatureFlagAssignment(userDataDir, {});
      },
      cloudReadReadiness: drainedCloudReadReadiness(),
      env: {
        CLAUDE_HOME: dirs.claudeHome,
        CL_AUTH_API_ORIGIN: server.origin,
        CODEX_HOME: dirs.codexHome,
      },
      userDataDir: dirs.userDataDir,
    });

    try {
      const panel = await gotoNavSettled(page, SESSIONS_NAV_ID);
      const row = panel
        .locator('[role="row"]', { hasText: LIST_SESSION_NAME })
        .first();
      await expect(row).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

      const customHeader = columnHeader(panel, CUSTOM_FIELD_COLUMN_ID);
      await expect(customHeader).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      await expect(
        row
          .locator(`[data-column-id="${CUSTOM_FIELD_COLUMN_ID}"]`)
          .getByRole("textbox")
      ).toHaveValue(CUSTOM_FIELD_VALUE);

      await panel.getByRole("button", { exact: true, name: "Options" }).click();
      await page.getByRole("menuitem", { name: TAGS_COLUMN_LABEL }).click();
      await page.keyboard.press("Escape");

      await expect(columnHeader(panel, SESSIONS_TAGS_COLUMN_ID)).toBeVisible({
        timeout: MOUNT_TIMEOUT_MS,
      });
      await expect(
        row.locator(`[data-column-id="${SESSIONS_TAGS_COLUMN_ID}"]`)
      ).toContainText(CLOUD_TAG.name);
      await panel.getByRole("button", { exact: true, name: "Options" }).click();
      await page
        .getByRole("menuitem", { name: "Comments", exact: true })
        .focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Escape");
      await expect(columnHeader(panel, "comments")).toBeVisible();
      await expect(row.locator('[data-column-id="comments"]')).toContainText(
        "3 comments"
      );

      await panel.getByRole("button", { exact: true, name: "Options" }).click();
      await page.getByRole("menuitem", { name: CUSTOM_FIELD_NAME }).click();
      await page.keyboard.press("Escape");

      await expect(customHeader).toHaveCount(0, { timeout: MOUNT_TIMEOUT_MS });
      await expect(columnHeader(panel, SESSIONS_TAGS_COLUMN_ID)).toBeVisible();
      await expect(customHeader).toHaveCount(0);

      const star = row.getByRole("button", {
        name: `Add ${LIST_SESSION_NAME} to favorites`,
      });
      await expect(star).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      await star.click();
      await expect(
        row.getByRole("button", {
          name: `Remove ${LIST_SESSION_NAME} from favorites`,
        })
      ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
});

function columnHeader(panel: Locator, columnId: string): Locator {
  return panel.locator(`[role="columnheader"][data-column-id="${columnId}"]`);
}

function sessionsColumnLabel(columnId: string): string {
  const spec = SESSIONS_COLUMN_SPECS.find((entry) => entry.id === columnId);
  if (!spec) {
    throw new Error(`No Sessions column spec declares ${columnId}.`);
  }
  return spec.label;
}
