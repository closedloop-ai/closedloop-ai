import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { InsightsSection } from "@closedloop-ai/loops-api/insights";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { SESSION_STATUS } from "@repo/api/src/types/session-status.ts";
import {
  WORKSPACE_MENU_ENTRY_LABEL,
  WORKSPACE_MENU_TRIGGER_LABEL,
  WorkspaceMenuEntryId,
} from "@repo/api/src/types/workspace-menu.ts";
import { DashboardTourAnchor } from "@repo/app/insights/components/overview/dashboard-tour-anchors.ts";
import { DesktopAuthStatus } from "../../src/shared/contracts.js";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  createAuthenticatedDesktopSessionRecord,
  startAuthenticatedBranchCloudServer,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import { DASHBOARD_HEADING } from "./helpers/dashboard-header-copy";
import { expectFixtureInsideDefaultDateWindow } from "./helpers/date-window-fixture-guard";
import { gotoHash, seedDesktopSettings } from "./helpers/desktop-app";
import {
  readInsightsSectionHold,
  releaseInsightsSectionHold,
} from "./helpers/insights-section-hold-gate";
import { seedSessionsList } from "./helpers/seed-branches-db";

const CONFIG_ID = "iss-10613";
const ORGANIZATION_NAME = "ISS-10613 workspace";
const SESSION_AGE_MS = 86_400_000;
const READ_TIMEOUT_MS = 45_000;
const HELD_SECTION = InsightsSection.Agents;

test("ISS-10613: after sign-out the populated guest Dashboard renders around a held insights section", async () => {
  test.setTimeout(240_000);
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "iss-10613-signout-guest-")
  );
  const server = await startAuthenticatedBranchCloudServer({
    extraRoutes: (request, response) => {
      const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      if (pathname !== "/desktop/identity") {
        return false;
      }
      writeApiResult(response, {
        userId: AUTHENTICATED_USER_ID,
        organizationId: AUTHENTICATED_ORGANIZATION_ID,
        email: "iss-10613@example.test",
        firstName: "Signout",
        lastName: null,
        organizationName: ORGANIZATION_NAME,
      });
      return true;
    },
  });

  try {
    const launched = await launchAuthenticatedDesktopApp({
      userDataDir,
      returningInstall: true,
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      insightsSectionHold: HELD_SECTION,
      env: { CL_AUTH_API_ORIGIN: server.origin },
      beforeLaunch: (profile) =>
        seedDesktopSettings(profile, {
          activeConfigId: CONFIG_ID,
          apiOrigin: server.origin,
          cloudConnectionEnabled: true,
          savedConfigs: [
            {
              id: CONFIG_ID,
              name: CONFIG_ID,
              apiOrigin: server.origin,
              gatewayId: AUTHENTICATED_GATEWAY_ID,
              webAppOrigin: "http://127.0.0.1:3000",
            },
          ],
        }),
    });
    try {
      const { app, page } = launched;
      const sessionAt = new Date(Date.now() - SESSION_AGE_MS).toISOString();
      expectFixtureInsideDefaultDateWindow(sessionAt, "ISS-10613 session");
      await seedSessionsList(userDataDir, [
        {
          sessionId: "iss-10613-local-session",
          at: sessionAt,
          status: SESSION_STATUS.INACTIVE,
        },
      ]);

      await gotoHash(page, "/dashboard");
      const trigger = page.getByRole("button", {
        name: WORKSPACE_MENU_TRIGGER_LABEL,
      });
      await expect(trigger).toContainText(ORGANIZATION_NAME, {
        timeout: 30_000,
      });
      await expect(authStatus(page)).resolves.toBe(
        DesktopAuthStatus.Authenticated
      );
      const heldBeforeSignOut = (await readInsightsSectionHold(app)).held;

      await trigger.click();
      await page
        .getByRole("menuitem", {
          name: WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.LogOut],
          exact: true,
        })
        .click();
      await expect
        .poll(() => authStatus(page))
        .toBe(DesktopAuthStatus.SignedOut);

      await expect
        .poll(async () => (await readInsightsSectionHold(app)).held, {
          message: "the guest source issued its own held Agents read",
          timeout: READ_TIMEOUT_MS,
        })
        .toBeGreaterThan(heldBeforeSignOut);

      await expect(
        page.getByRole("heading", {
          exact: true,
          level: 1,
          name: DASHBOARD_HEADING,
        })
      ).toBeVisible();
      await expect(kpiValue(page, "Sessions")).toHaveText("1", {
        timeout: READ_TIMEOUT_MS,
      });
      await expect(rowShimmer(page, DashboardTourAnchor.Models)).toHaveCount(1);
      expect((await readInsightsSectionHold(app)).parked).toBeGreaterThan(0);

      await releaseInsightsSectionHold(app);
      await expect(rowShimmer(page, DashboardTourAnchor.Models)).toHaveCount(
        0,
        { timeout: READ_TIMEOUT_MS }
      );
      await expect(kpiValue(page, "Sessions")).toHaveText("1");
      expect((await readInsightsSectionHold(app)).parked).toBe(0);
      expect(launched.pageErrors).toEqual([]);
    } finally {
      await launched.cleanup();
    }
  } finally {
    await server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

function authStatus(page: Page): Promise<string> {
  return page.evaluate(
    async () => (await window.desktopApi.getDesktopAuthState()).status
  );
}

function kpiValue(page: Page, label: string): Locator {
  return page
    .locator(`[data-tour="${DashboardTourAnchor.Stats}"] [data-slot="card"]`)
    .filter({ hasText: label })
    .locator('[data-slot="card-title"] span')
    .first();
}

function rowShimmer(page: Page, anchor: DashboardTourAnchor): Locator {
  return page.locator(`[data-tour="${anchor}"] .list-loading-shimmer`);
}
