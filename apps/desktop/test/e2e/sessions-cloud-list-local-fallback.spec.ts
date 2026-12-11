import { expect, test } from "@playwright/test";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  createAuthenticatedDesktopSessionRecord,
} from "./helpers/branch-details-authenticated-cloud";
import {
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  drainedCloudReadReadiness,
  gotoNavSettled,
} from "./helpers/desktop-app";
import { initializeDesktopProfileSchema } from "./helpers/initialize-desktop-profile-schema";
import {
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
  seededSessionsEnv,
} from "./helpers/seeded-sessions-list";
import {
  failSessionsList,
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
  waitForLocalSessionsFallbackReady,
} from "./helpers/session-detail-authenticated-cloud";

const LOCAL_SESSION_ID = "55555555-5555-4555-8555-555555555572";
const LOCAL_SESSION_NAME = "Local fallback session";
const MOUNT_TIMEOUT_MS = 120_000;

test("cloud list failure renders the local fallback through the launched Desktop app", async () => {
  test.setTimeout(300_000);
  const dirs = makeSeededSessionsDirs("prd-728-cloud-local-fallback");
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: failSessionsList,
  });

  try {
    await initializeDesktopProfileSchema(dirs.userDataDir);
    await waitForBranchesSchema(dirs.userDataDir);
    await seedSessionsList(dirs.userDataDir, [
      { name: LOCAL_SESSION_NAME, sessionId: LOCAL_SESSION_ID },
    ]);

    const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp({
      beforeLaunch: (userDataDir) => {
        seedCloudSessionDetailProfile(userDataDir, server.origin);
      },
      cloudReadReadiness: drainedCloudReadReadiness(),
      env: seededSessionsEnv(dirs, { CL_AUTH_API_ORIGIN: server.origin }),
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      userDataDir: dirs.userDataDir,
    });

    try {
      await waitForLocalSessionsFallbackReady(page, [LOCAL_SESSION_ID]);
      const panel = await gotoNavSettled(page, "sessions");
      await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);
      await expect(
        panel.getByRole("link", { name: LOCAL_SESSION_NAME })
      ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      await expect(panel.getByTestId("read-source-badge")).toHaveCount(0);
      expect(
        server.requests.some(
          (request) =>
            request.method === "GET" &&
            request.pathname === "/agent-sessions" &&
            request.authorization === `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
        )
      ).toBe(true);
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
});
