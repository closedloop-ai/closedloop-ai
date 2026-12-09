import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import type { DesktopIdentity } from "@repo/api/src/types/desktop-identity.ts";
import type { GitHubIntegrationStatus } from "@repo/api/src/types/github.ts";
import {
  OnboardingEvent,
  type OnboardingEventInput,
} from "@repo/api/src/types/onboarding-events.ts";
import {
  type GuidedOnboardingSnapshot,
  guidedOnboardingTransitionRequestSchema,
} from "@repo/api/src/types/onboarding-guided.ts";
import {
  OnboardingRestoreOutcome,
  restoreOnboardingState,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence.ts";
import {
  AccountProvider,
  AccountStatus,
  createInitialOnboardingState,
  KnownFlag,
  OnboardingHost,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase.ts";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience.ts";
import { desktopGuestGuidedOnboardingStorageKey } from "../../src/renderer/components/dashboard/dashboard-storage-keys";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  createAuthenticatedDesktopSessionRecord,
  rejectUnauthorized,
  startAuthenticatedBranchCloudServer,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import {
  drainedCloudReadReadiness,
  gotoNavSettled,
  seedDesktopSettings,
} from "./helpers/desktop-app";

const CHOOSE_ORGANIZATION_DIALOG_NAME = "Choose an organization";
const SYNC_POLICY_EYEBROW = "Your data, your choice";
const CLOUD_PROFILE_ID = "iss-12476-cloud-profile";
const DASHBOARD_NAV = "dashboard";
const STEP_BUDGET_MS = 30_000;
const E2E_BUDGET_MS = 240_000;

test("ISS-12476: an active organization skips Choose an organization and the direct history restores on relaunch", async () => {
  test.setTimeout(E2E_BUDGET_MS);

  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "iss-12476-desktop-claude-")
  );
  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "iss-12476-desktop-codex-")
  );
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "iss-12476-desktop-udd-")
  );
  const cloud = createOrganizationSkipCloud();
  const server = await startAuthenticatedBranchCloudServer({
    extraRoutes: cloud.route,
  });
  const launchOptions = {
    sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
    beforeLaunch: (launchUserDataDir: string) => {
      seedDesktopSettings(launchUserDataDir, {
        ...cloudProfileSettings(server.origin),
      });
    },
    cloudReadReadiness: drainedCloudReadReadiness(),
    env: {
      CL_AUTH_API_ORIGIN: server.origin,
      CLAUDE_HOME: claudeHome,
      CODEX_HOME: codexHome,
    },
    userDataDir,
  };

  try {
    const first = await launchAuthenticatedDesktopApp(launchOptions);
    try {
      await first.page.evaluate(
        ({ key, record }) => localStorage.setItem(key, record),
        {
          key: desktopGuestGuidedOnboardingStorageKey,
          record: JSON.stringify(guestRecordParkedOnAccount()),
        }
      );
      await first.page.reload();
      await gotoNavSettled(first.page, DASHBOARD_NAV);

      await expect(first.page.getByText(SYNC_POLICY_EYEBROW)).toBeVisible({
        timeout: STEP_BUDGET_MS,
      });
      await expect(
        first.page.getByRole("dialog", {
          name: CHOOSE_ORGANIZATION_DIALOG_NAME,
        })
      ).toHaveCount(0);
      expect(cloud.posted).toEqual([
        {
          provider: AccountProvider.Google,
          type: OnboardingEvent.AccountEstablished,
        },
      ] satisfies OnboardingEventInput[]);
      expect(cloud.chain()).toEqual([
        OnboardingPhase.Welcome,
        OnboardingPhase.SessionDiscovery,
        OnboardingPhase.Account,
        OnboardingPhase.SyncPolicy,
      ]);
      expect(first.pageErrors).toEqual([]);
    } finally {
      await first.cleanup();
    }

    const relaunch = await launchAuthenticatedDesktopApp(launchOptions);
    try {
      await gotoNavSettled(relaunch.page, DASHBOARD_NAV);
      await expect(relaunch.page.getByText(SYNC_POLICY_EYEBROW)).toBeVisible({
        timeout: STEP_BUDGET_MS,
      });
      await expect(
        relaunch.page.getByRole("dialog", {
          name: CHOOSE_ORGANIZATION_DIALOG_NAME,
        })
      ).toHaveCount(0);
      expect(cloud.restoreOutcome()).toBe(OnboardingRestoreOutcome.Restored);
      expect(relaunch.pageErrors).toEqual([]);
    } finally {
      await relaunch.cleanup();
    }
  } finally {
    await server.close();
    fs.rmSync(userDataDir, { force: true, recursive: true });
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
  }
});

type OrganizationSkipCloud = {
  chain: () => readonly OnboardingPhase[];
  posted: OnboardingEventInput[];
  restoreOutcome: () => OnboardingRestoreOutcome;
  route: (request: IncomingMessage, response: ServerResponse) => boolean;
};

function createOrganizationSkipCloud(): OrganizationSkipCloud {
  let snapshot = firstRunSnapshot();
  const posted: OnboardingEventInput[] = [];

  function applyTransition(body: string, response: ServerResponse): void {
    const command = guidedOnboardingTransitionRequestSchema.parse(
      JSON.parse(body)
    );
    if (command.revision !== snapshot.revision) {
      response.statusCode = 409;
      writeApiResult(response, snapshot);
      return;
    }
    if (
      restoreOnboardingState(command.state, command.host).outcome !==
      OnboardingRestoreOutcome.Restored
    ) {
      response.statusCode = 400;
      writeApiResult(response, null);
      return;
    }
    posted.push(command.event);
    snapshot = {
      ...snapshot,
      attemptId: "attempt-iss-12476-desktop",
      revision: snapshot.revision + 1,
      state: command.state,
    };
    writeApiResult(response, snapshot);
  }

  function readBody(request: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => {
        body += chunk;
      });
      request.on("end", () => resolve(body));
      request.on("error", reject);
    });
  }

  function route(request: IncomingMessage, response: ServerResponse): boolean {
    const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (!ORGANIZATION_SKIP_PATHS.has(pathname)) {
      return false;
    }
    if (
      request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
    ) {
      rejectUnauthorized(response);
      return true;
    }
    if (request.method === "POST" && pathname === GUIDED_TRANSITION_PATH) {
      readBody(request)
        .then((body) => applyTransition(body, response))
        .catch(() => {
          response.statusCode = 400;
          writeApiResult(response, null);
        });
      return true;
    }
    if (request.method !== "GET") {
      return false;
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

  function restored() {
    return restoreOnboardingState(snapshot.state, OnboardingHost.Desktop);
  }

  return {
    chain: () => [...restored().state.history, restored().state.phase],
    posted,
    restoreOutcome: () => restored().outcome,
    route,
  };
}

function guestRecordParkedOnAccount() {
  return {
    revision: 2,
    state: {
      accountProvider: null,
      history: [OnboardingPhase.Welcome, OnboardingPhase.SessionDiscovery],
      organizationEstablished: false,
      phase: OnboardingPhase.Account,
      resuming: false,
      version: 1,
    },
  };
}

function firstRunSnapshot(): GuidedOnboardingSnapshot {
  return {
    attemptId: null,
    context: {
      accountProvider: AccountProvider.Google,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: true,
      githubConnected: false,
      membership: OrganizationMembership.FirstUser,
      organizationHasSyncedSessionData: KnownFlag.Unknown,
      teamInvited: false,
      tourCompleted: false,
    },
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Absent,
    revision: 0,
    state: serializeOnboardingState(createInitialOnboardingState()),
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
        name: "ISS-12476 Cloud E2E",
        webAppOrigin: "http://127.0.0.1:3000",
      },
    ],
  };
}

function desktopIdentity(): DesktopIdentity {
  return {
    email: "desktop-iss-12476@example.test",
    firstName: "Desktop",
    lastName: "User",
    organizationId: AUTHENTICATED_ORGANIZATION_ID,
    organizationName: "ISS-12476 Org",
    organizationSlug: "iss-12476",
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

const ORGANIZATION_SKIP_PATHS = new Set([
  DESKTOP_IDENTITY_PATH,
  GITHUB_INTEGRATION_PATH,
  GUIDED_SNAPSHOT_PATH,
  GUIDED_TRANSITION_PATH,
]);
