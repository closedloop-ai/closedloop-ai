import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { type ElectronApplication, expect, test } from "@playwright/test";
import type { DesktopIdentity } from "@repo/api/src/types/desktop-identity.ts";
import {
  GitHubDataConnectionSource,
  type GitHubIntegrationStatus,
} from "@repo/api/src/types/github.ts";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided.ts";
import {
  OnboardingRestoreOutcome,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence.ts";
import {
  AccountProvider,
  AccountStatus,
  KnownFlag,
  OnboardingHost,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase.ts";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience.ts";
import {
  E2E_NO_REVEAL_ARG,
  SUPPRESSED_APP_ACTIVATIONS_KEY,
} from "../../src/main/lifecycle/window-reveal-suppression.js";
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
import {
  installOpenExternalSpy,
  openedUrls,
} from "./helpers/open-external-spy";

declare global {
  // biome-ignore lint/style/useConsistentTypeDefinitions: Global DOM Window must be interface-merged; a type alias cannot augment it.
  interface Window {
    desktopApi: {
      getDesktopAuthState: () => Promise<DesktopAuthState>;
    };
  }
}

const GITHUB_STEP_HEADING = "Connect GitHub to finish setup";
const CONNECT_CTA_LABEL = "Continue with GitHub";

const CLOUD_PROFILE_ID = "github-connect-return-cloud-profile";
const WEB_APP_ORIGIN = "http://127.0.0.1:3000";
const CLERK_LINK_PATH = "/connect/github/link";
const STEP_BUDGET_MS = 30_000;
const RETURN_BUDGET_MS = 30_000;
const E2E_BUDGET_MS = 180_000;

for (const completesDuringHandoff of [false, true]) {
  test(`Desktop comes back to the front when GitHub connects ${completesDuringHandoff ? "during the browser handoff" : "after the browser handoff"}`, async () => {
    test.setTimeout(E2E_BUDGET_MS);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "github-connect-return-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "github-connect-return-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "github-connect-return-udd-")
    );
    const cloud = createGitHubStepCloud();
    const server = await startAuthenticatedBranchCloudServer({
      extraRoutes: cloud.route,
    });

    try {
      const seedLaunch = await launchAuthenticatedDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        userDataDir,
      });
      try {
        await seedAuthenticatedDesktopSession(seedLaunch.app, userDataDir);
      } finally {
        await seedLaunch.cleanup();
      }

      const { app, page, pageErrors, cleanup } =
        await launchAuthenticatedDesktopApp({
          beforeLaunch: (launchUserDataDir) => {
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
        });

      try {
        await installOpenExternalSpy(app);
        if (completesDuringHandoff) {
          await completeDuringBrowserHandoff(app, server.origin);
        }
        await installAppFocusSpy(app);
        const revealSuppressed = await app.evaluate(
          (_electron, arg) => process.argv.includes(arg),
          E2E_NO_REVEAL_ARG
        );
        const activations = () =>
          revealSuppressed
            ? suppressedAppActivations(app)
            : appFocusSteals(app);
        await expect
          .poll(
            () => page.evaluate(() => window.desktopApi.getDesktopAuthState()),
            { timeout: STEP_BUDGET_MS }
          )
          .toMatchObject({
            organizationId: AUTHENTICATED_ORGANIZATION_ID,
            status: DesktopAuthStatus.Authenticated,
            userId: AUTHENTICATED_USER_ID,
          });

        await gotoNavSettled(page, "dashboard");
        await expect(
          page.getByRole("heading", { name: GITHUB_STEP_HEADING })
        ).toBeVisible({ timeout: STEP_BUDGET_MS });
        await page
          .getByRole("button", { exact: true, name: CONNECT_CTA_LABEL })
          .first()
          .click();

        await expect
          .poll(
            async () =>
              (await openedUrls(app)).some(
                (url) => new URL(url).pathname === CLERK_LINK_PATH
              ),
            { timeout: STEP_BUDGET_MS }
          )
          .toBe(true);
        if (!completesDuringHandoff) {
          expect(await activations()).toBe(0);
          cloud.completeConnect();
        }

        await expect
          .poll(activations, { timeout: RETURN_BUDGET_MS })
          .toBeGreaterThan(0);
        expect(
          {
            appFocusRan: (await appFocusSteals(app)) > 0,
            recorded: (await suppressedAppActivations(app)) > 0,
          },
          "a suppressed launch records the activation; only a revealed one runs app.focus"
        ).toEqual({
          appFocusRan: !revealSuppressed,
          recorded: revealSuppressed,
        });
        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      await server.close();
      fs.rmSync(userDataDir, { force: true, recursive: true });
      fs.rmSync(claudeHome, { force: true, recursive: true });
      fs.rmSync(codexHome, { force: true, recursive: true });
    }
  });
}

async function installAppFocusSpy(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electronApp }) => {
    const recorder = globalThis as unknown as { __appFocusSteals: number };
    recorder.__appFocusSteals = 0;
    electronApp.focus = (options?: { steal?: boolean }) => {
      if (options?.steal === true) {
        recorder.__appFocusSteals += 1;
      }
    };
  });
}

function suppressedAppActivations(app: ElectronApplication): Promise<number> {
  return app.evaluate((_electron, key) => {
    const recorded: number | undefined = Reflect.get(globalThis, key);
    return recorded ?? 0;
  }, SUPPRESSED_APP_ACTIVATIONS_KEY);
}

function appFocusSteals(app: ElectronApplication): Promise<number> {
  return app.evaluate(
    () =>
      (globalThis as unknown as { __appFocusSteals?: number })
        .__appFocusSteals ?? 0
  );
}

type GitHubStepCloud = {
  completeConnect: () => void;
  route: (request: IncomingMessage, response: ServerResponse) => boolean;
};

function createGitHubStepCloud(): GitHubStepCloud {
  let connected = false;

  function route(request: IncomingMessage, response: ServerResponse): boolean {
    const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (pathname === CONNECT_COMPLETE_PATH && request.method === "POST") {
      connected = true;
      writeApiResult(response, {});
      return true;
    }
    if (!GITHUB_STEP_PATHS.has(pathname) || request.method !== "GET") {
      return false;
    }
    if (
      request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
    ) {
      rejectUnauthorized(response);
      return true;
    }
    if (pathname === GUIDED_SNAPSHOT_PATH) {
      writeApiResult(response, githubStepSnapshot(connected));
      return true;
    }
    if (pathname === DESKTOP_IDENTITY_PATH) {
      writeApiResult(response, desktopIdentity());
      return true;
    }
    writeApiResult(response, gitHubStatus(connected));
    return true;
  }

  return {
    completeConnect: () => {
      connected = true;
    },
    route,
  };
}

function githubStepSnapshot(
  githubConnected: boolean
): GuidedOnboardingSnapshot {
  return {
    attemptId: "attempt-github-connect-return",
    context: {
      accountProvider: AccountProvider.Google,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: true,
      githubConnected,
      membership: OrganizationMembership.FirstUser,
      organizationHasSyncedSessionData: KnownFlag.No,
      teamInvited: false,
      tourCompleted: false,
    },
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision: 6,
    startedOnHost: OnboardingHost.Desktop,
    state: serializeOnboardingState({
      accountProvider: AccountProvider.Google,
      history: [
        OnboardingPhase.Welcome,
        OnboardingPhase.SessionDiscovery,
        OnboardingPhase.Account,
        OnboardingPhase.CreateOrganization,
        OnboardingPhase.SyncPolicy,
        OnboardingPhase.InviteTeam,
      ],
      organizationEstablished: true,
      phase: OnboardingPhase.ConnectGitHub,
      resuming: false,
    }),
  };
}

function gitHubStatus(connected: boolean): GitHubIntegrationStatus {
  return {
    connected: false,
    githubDataConnection: {
      connected,
      oauthRequiredReasons: [],
      sources: connected ? [GitHubDataConnectionSource.UserOAuth] : [],
    },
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
        name: "GitHub Connect Return E2E",
        webAppOrigin: WEB_APP_ORIGIN,
      },
    ],
  };
}

function desktopIdentity(): DesktopIdentity {
  return {
    email: "desktop-github-return@example.test",
    firstName: "Desktop",
    lastName: "User",
    organizationId: AUTHENTICATED_ORGANIZATION_ID,
    organizationName: "New DMG Org Onboarding",
    organizationSlug: "new-dmg-org-onboarding",
    sessionSyncPolicyEnabled: true,
    sessionSyncPolicySupported: true,
    userId: AUTHENTICATED_USER_ID,
  };
}

const DESKTOP_IDENTITY_PATH = "/desktop/identity";
const GITHUB_INTEGRATION_PATH = "/integrations/github";
const GUIDED_SNAPSHOT_PATH = "/onboarding/guided/snapshot";

const GITHUB_STEP_PATHS = new Set([
  DESKTOP_IDENTITY_PATH,
  GITHUB_INTEGRATION_PATH,
  GUIDED_SNAPSHOT_PATH,
]);

async function completeDuringBrowserHandoff(
  app: ElectronApplication,
  origin: string
): Promise<void> {
  await app.evaluate(({ shell }, completeUrl) => {
    const recordOpen = shell.openExternal;
    shell.openExternal = async (url: string) => {
      await recordOpen(url);
      await fetch(completeUrl, { method: "POST" });
    };
  }, `${origin}${CONNECT_COMPLETE_PATH}`);
}

const CONNECT_COMPLETE_PATH = "/test/github-connect-complete";
