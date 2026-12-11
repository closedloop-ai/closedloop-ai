import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import type { DesktopIdentity } from "@repo/api/src/types/desktop-identity.ts";
import type { GitHubIntegrationStatus } from "@repo/api/src/types/github.ts";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided.ts";
import {
  OnboardingRestoreOutcome,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence.ts";
import {
  AccountProvider,
  AccountStatus,
  KnownFlag,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase.ts";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience.ts";
import { INVITE_DIALOG_NAME } from "../../../../e2e/helpers/guided-onboarding-step-copy";
import { currentUser } from "../../../../e2e/helpers/mock-users";
import {
  expectRosterPhotosFellBack,
  expectRosterPhotosLoaded,
  installRosterPhotoRoutes,
  RosterPhotoState,
  rosterUsersPayload,
} from "../../../../e2e/helpers/onboarding-roster-photo-fixture";
import type { PhotoRouteCounts } from "../../../../e2e/helpers/person-photo-evidence";
import {
  type DesktopAuthState,
  DesktopAuthStatus,
} from "../../src/shared/contracts.js";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  rejectUnauthorized,
  seedAuthenticatedDesktopSession,
  startAuthenticatedBranchCloudServer,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import {
  drainedCloudReadReadiness,
  gotoNavSettled,
  seedDesktopSettings,
} from "./helpers/desktop-app";

declare global {
  // biome-ignore lint/style/useConsistentTypeDefinitions: Global DOM Window must be interface-merged; a type alias cannot augment it.
  interface Window {
    desktopApi: {
      getDesktopAuthState: () => Promise<DesktopAuthState>;
    };
  }
}

const CLOUD_PROFILE_ID = "iss-12341-roster-cloud-profile";
const DASHBOARD_NAV = "dashboard";
const STEP_BUDGET_MS = 30_000;
const E2E_BUDGET_MS = 300_000;

test("ISS-12341: the invite roster draws teammate photos, then initials when they fail", async () => {
  test.setTimeout(E2E_BUDGET_MS);

  const dirs = makeHarnessDirs();
  const cloud = createRosterCloud();
  const server = await startAuthenticatedBranchCloudServer({
    extraRoutes: cloud.route,
  });

  try {
    await seedRestorableSession(dirs);
    const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp({
      beforeLaunch: (launchUserDataDir) => {
        seedDesktopSettings(launchUserDataDir, {
          ...cloudProfileSettings(server.origin),
        });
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
      const counts = await installRosterPhotoRoutes(page);
      await expectAuthenticated(page);
      await gotoNavSettled(page, DASHBOARD_NAV);

      await expectRosterPhotosLoaded(await inviteDialog(page));
      expect(counts.loadable).toBeGreaterThanOrEqual(2);

      cloud.servePhotoState(RosterPhotoState.Failed);
      await reloadUntilPhotoFailed(page, counts);
      await expectRosterPhotosFellBack(await inviteDialog(page), counts);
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
    claudeHome: fs.mkdtempSync(path.join(os.tmpdir(), "iss-12341-roster-cl-")),
    codexHome: fs.mkdtempSync(path.join(os.tmpdir(), "iss-12341-roster-cx-")),
    userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), "iss-12341-roster-ud-")),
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
    await seedAuthenticatedDesktopSession(seedLaunch.app, dirs.userDataDir);
  } finally {
    await seedLaunch.cleanup();
  }
}

async function expectAuthenticated(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.desktopApi.getDesktopAuthState()), {
      timeout: STEP_BUDGET_MS,
    })
    .toMatchObject({
      organizationId: AUTHENTICATED_ORGANIZATION_ID,
      status: DesktopAuthStatus.Authenticated,
      userId: AUTHENTICATED_USER_ID,
    });
}

async function inviteDialog(page: Page) {
  const dialog = page.getByRole("dialog", { name: INVITE_DIALOG_NAME });
  await expect(dialog).toBeVisible({ timeout: STEP_BUDGET_MS });
  return dialog;
}

async function reloadUntilPhotoFailed(
  page: Page,
  counts: PhotoRouteCounts
): Promise<void> {
  const servedBefore = counts.failed;
  await page.reload();
  await expectAuthenticated(page);
  await gotoNavSettled(page, DASHBOARD_NAV);
  await expect
    .poll(() => counts.failed, { timeout: STEP_BUDGET_MS })
    .toBeGreaterThan(servedBefore);
}

type RosterCloud = {
  route: (request: IncomingMessage, response: ServerResponse) => boolean;
  servePhotoState: (state: RosterPhotoState) => void;
};

function createRosterCloud(): RosterCloud {
  let photoState: RosterPhotoState = RosterPhotoState.Loadable;
  const snapshot = inviteStepSnapshot();
  const signer = currentUser({
    id: AUTHENTICATED_USER_ID,
    organizationId: AUTHENTICATED_ORGANIZATION_ID,
  });

  function route(request: IncomingMessage, response: ServerResponse): boolean {
    const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (!ROSTER_STEP_PATHS.has(pathname)) {
      return false;
    }
    if (
      request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
    ) {
      rejectUnauthorized(response);
      return true;
    }
    if (pathname === GUIDED_TRANSITION_PATH) {
      writeApiResult(response, snapshot);
      return true;
    }
    if (request.method !== "GET") {
      return false;
    }
    if (pathname === USERS_PATH) {
      writeApiResult(response, rosterUsersPayload(photoState, signer));
      return true;
    }
    if (pathname === ME_PATH) {
      writeApiResult(response, signer);
      return true;
    }
    if (pathname === GUIDED_SNAPSHOT_PATH) {
      writeApiResult(response, snapshot);
      return true;
    }
    if (pathname === DESKTOP_IDENTITY_PATH) {
      writeApiResult(response, desktopIdentity());
      return true;
    }
    if (pathname === GITHUB_INTEGRATION_PATH) {
      writeApiResult(response, disconnectedGitHubStatus());
      return true;
    }
    return false;
  }

  return {
    route,
    servePhotoState: (state) => {
      photoState = state;
    },
  };
}

function inviteStepSnapshot(): GuidedOnboardingSnapshot {
  return {
    attemptId: "attempt-iss-12341-roster-desktop",
    context: {
      accountProvider: AccountProvider.Email,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: true,
      githubConnected: false,
      membership: OrganizationMembership.FirstUser,
      organizationHasSyncedSessionData: KnownFlag.No,
      teamInvited: false,
      tourCompleted: false,
    },
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision: 5,
    state: serializeOnboardingState({
      accountProvider: AccountProvider.Email,
      history: [
        OnboardingPhase.Welcome,
        OnboardingPhase.SessionDiscovery,
        OnboardingPhase.Account,
        OnboardingPhase.ChooseOrganization,
        OnboardingPhase.SyncPolicy,
      ],
      organizationEstablished: true,
      phase: OnboardingPhase.InviteTeam,
      resuming: false,
    }),
  };
}

function cloudProfileSettings(origin: string): Record<string, unknown> {
  return {
    activeConfigId: CLOUD_PROFILE_ID,
    apiOrigin: origin,
    cloudConnectionEnabled: true,
    savedConfigs: [
      {
        apiOrigin: origin,
        gatewayId: AUTHENTICATED_GATEWAY_ID,
        id: CLOUD_PROFILE_ID,
        name: "ISS-12341 Roster Photo E2E",
        webAppOrigin: "http://127.0.0.1:3000",
      },
    ],
  };
}

function desktopIdentity(): DesktopIdentity {
  return {
    email: "desktop-iss-12341@example.test",
    firstName: "Desktop",
    lastName: "User",
    organizationId: AUTHENTICATED_ORGANIZATION_ID,
    organizationName: "ISS-12341 Org",
    organizationSlug: "iss-12341",
    sessionSyncPolicyEnabled: true,
    sessionSyncPolicySupported: true,
    userId: AUTHENTICATED_USER_ID,
  };
}

function disconnectedGitHubStatus(): GitHubIntegrationStatus {
  return {
    connected: false,
    githubDataConnection: {
      connected: false,
      oauthRequiredReasons: [],
      sources: [],
    },
  };
}

const DESKTOP_IDENTITY_PATH = "/desktop/identity";
const GITHUB_INTEGRATION_PATH = "/integrations/github";
const GUIDED_SNAPSHOT_PATH = "/onboarding/guided/snapshot";
const GUIDED_TRANSITION_PATH = "/onboarding/guided/transition";
const ME_PATH = "/me";
const USERS_PATH = "/users";

const ROSTER_STEP_PATHS = new Set([
  DESKTOP_IDENTITY_PATH,
  GITHUB_INTEGRATION_PATH,
  GUIDED_SNAPSHOT_PATH,
  GUIDED_TRANSITION_PATH,
  ME_PATH,
  USERS_PATH,
]);
