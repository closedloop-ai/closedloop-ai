import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import type { BranchPageDetail } from "@repo/api/src/types/branch";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab.ts";
import {
  BRANCH_ID,
  detailFor,
} from "../../../../e2e/helpers/branch-details-comprehensive-data";
import {
  DETAILS_SESSION_UPLOADER,
  DetailsPhotoState,
  detailsCreatorFixture,
  detailsOwnerFixture,
  expectDetailsPersonPhotosFellBack,
  expectDetailsPersonPhotosLoaded,
  installDetailsPersonPhotoRoutes,
} from "../../../../e2e/helpers/details-person-row-photo-fixture";
import type { PhotoRouteCounts } from "../../../../e2e/helpers/person-photo-evidence";
import { DesktopAuthStatus } from "../../src/shared/contracts.js";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  seedAuthenticatedDesktopSession,
  startAuthenticatedBranchCloudServer,
} from "./helpers/branch-details-authenticated-cloud";
import {
  drainedCloudReadReadiness,
  gotoHash,
  seedDesktopFeatureFlags,
  seedDesktopSettings,
} from "./helpers/desktop-app";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";
import {
  CLOUD_SESSION_DETAIL_ID,
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
} from "./helpers/session-detail-authenticated-cloud";

const BRANCH_PROFILE_ID = "iss-12341-details-person-photo-profile";
const MOUNT_TIMEOUT_MS = 30_000;
const ARM_TIMEOUT_MS = 300_000;
const WIDE_VIEWPORT = { height: 900, width: 1440 };

test("Session Details Owner and Created by draw a loaded photo, then initials when it fails (ISS-12341)", async () => {
  test.setTimeout(ARM_TIMEOUT_MS);

  const detailOverrides: Partial<AgentSessionDetail> = {
    assignee: detailsOwnerFixture(DetailsPhotoState.Loadable),
    createdBy: detailsCreatorFixture(DetailsPhotoState.Loadable),
    user: DETAILS_SESSION_UPLOADER,
  };
  const server = await startAuthenticatedSessionDetailCloudServer({
    detailOverrides,
  });
  const dirs = makeHarnessDirs();

  try {
    await seedRestorableSession(dirs);
    const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp({
      beforeLaunch: (launchUserDataDir) => {
        seedCloudSessionDetailProfile(launchUserDataDir, server.origin, {});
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
      const counts = await installDetailsPersonPhotoRoutes(page);
      await expectAuthenticated(page);
      await page.setViewportSize(WIDE_VIEWPORT);
      await gotoHash(
        page,
        `/sessions/${CLOUD_SESSION_DETAIL_ID}?tab=${ArtifactDetailTab.Details}`
      );

      const details = await detailsPanel(page);
      await expectDetailsPersonPhotosLoaded(details);
      expect(counts.loadable).toBeGreaterThanOrEqual(2);

      await servePhotoState(page, counts, () => {
        detailOverrides.createdBy = detailsCreatorFixture(
          DetailsPhotoState.Failed
        );
        detailOverrides.assignee = detailsOwnerFixture(
          DetailsPhotoState.Failed
        );
      });
      await expectDetailsPersonPhotosFellBack(await detailsPanel(page), counts);
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupHarnessDirs(dirs);
  }
});

test("Branch Details Owner and Created by draw a loaded photo, then initials when it fails (ISS-12341)", async () => {
  test.setTimeout(ARM_TIMEOUT_MS);

  let photoState: DetailsPhotoState = DetailsPhotoState.Loadable;
  const server = await startAuthenticatedBranchCloudServer({
    detailFactory: (pullRequestNumber): BranchPageDetail => ({
      ...detailFor(pullRequestNumber),
      assignee: detailsOwnerFixture(photoState),
      createdBy: detailsCreatorFixture(photoState),
    }),
  });
  const dirs = makeHarnessDirs();

  try {
    await seedRestorableSession(dirs);
    const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp({
      beforeLaunch: (launchUserDataDir) => {
        seedDesktopSettings(launchUserDataDir, {
          activeConfigId: BRANCH_PROFILE_ID,
          apiOrigin: server.origin,
          cloudConnectionEnabled: true,
          savedConfigs: [
            {
              apiOrigin: server.origin,
              gatewayId: AUTHENTICATED_GATEWAY_ID,
              id: BRANCH_PROFILE_ID,
              name: "ISS-12341 Details Person Photo E2E",
              webAppOrigin: "http://127.0.0.1:3000",
            },
          ],
        });
        seedDesktopFeatureFlags(launchUserDataDir, {});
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
      const counts = await installDetailsPersonPhotoRoutes(page);
      await expectAuthenticated(page);
      await page.setViewportSize(WIDE_VIEWPORT);
      await gotoHash(
        page,
        `/branches/${BRANCH_ID}?tab=${ArtifactDetailTab.Details}`
      );

      const details = await detailsPanel(page);
      await expect(
        details.getByRole("heading", { name: "Branch details" })
      ).toBeVisible();
      await expectDetailsPersonPhotosLoaded(details);
      expect(counts.loadable).toBeGreaterThanOrEqual(2);

      await servePhotoState(page, counts, () => {
        photoState = DetailsPhotoState.Failed;
      });
      await expectDetailsPersonPhotosFellBack(await detailsPanel(page), counts);
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupHarnessDirs(dirs);
  }
});

type HarnessDirs = {
  claudeHome: string;
  codexHome: string;
  userDataDir: string;
};

function makeHarnessDirs(): HarnessDirs {
  return {
    claudeHome: fs.mkdtempSync(path.join(os.tmpdir(), "iss-12341-claude-")),
    codexHome: fs.mkdtempSync(path.join(os.tmpdir(), "iss-12341-codex-")),
    userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), "iss-12341-udd-")),
  };
}

function cleanupHarnessDirs(dirs: HarnessDirs): void {
  for (const dir of [dirs.userDataDir, dirs.codexHome, dirs.claudeHome]) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
}

async function seedRestorableSession(dirs: HarnessDirs): Promise<void> {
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
}

async function expectAuthenticated(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.desktopApi.getDesktopAuthState()))
    .toMatchObject({
      organizationId: AUTHENTICATED_ORGANIZATION_ID,
      status: DesktopAuthStatus.Authenticated,
      userId: AUTHENTICATED_USER_ID,
    });
}

async function detailsPanel(page: Page): Promise<Locator> {
  const panel = page.getByRole("tabpanel", { exact: true, name: "Details" });
  await expect(panel).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
  return panel;
}

async function servePhotoState(
  page: Page,
  counts: PhotoRouteCounts,
  mutate: () => void
): Promise<void> {
  mutate();
  const servedBefore = counts.failed;
  await page.reload();
  await expectAuthenticated(page);
  await expect.poll(() => counts.failed).toBeGreaterThan(servedBefore);
}
