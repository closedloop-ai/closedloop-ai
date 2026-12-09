import type { Page } from "@playwright/test";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  AccountStatus,
  KnownFlag,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import type { TeamWithCounts } from "@repo/api/src/types/teams";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import { waitForClerkUser } from "./app-bootstrap";

const SYNTHETIC_ORG_ID = "org-e2e-synthetic";
const SYNTHETIC_CREATED_AT = new Date("2026-01-01T00:00:00.000Z");

export const SYNTHETIC_TEAMS: TeamWithCounts[] = [
  {
    id: "team-e2e-synthetic-alpha",
    organizationId: SYNTHETIC_ORG_ID,
    name: "E2E Synthetic Team Alpha",
    slug: "e2e-synthetic-team-alpha",
    createdAt: SYNTHETIC_CREATED_AT,
    updatedAt: SYNTHETIC_CREATED_AT,
    memberCount: 3,
    projectCount: 2,
  },
  {
    id: "team-e2e-synthetic-beta",
    organizationId: SYNTHETIC_ORG_ID,
    name: "E2E Synthetic Team Beta",
    slug: "e2e-synthetic-team-beta",
    createdAt: SYNTHETIC_CREATED_AT,
    updatedAt: SYNTHETIC_CREATED_AT,
    memberCount: 1,
    projectCount: 0,
  },
];

export const FEATURE_FLAGS_STORAGE_KEY = "closedloop:e2e-feature-flags";

type MockedFeatureFlag = {
  enabled: boolean;
  metadata: Record<string, never>;
  variant: null;
};

export type MockedFeatureFlagsResponse = {
  errorsWhileComputingFlags: false;
  featureFlagPayloads: Record<string, never>;
  featureFlags: Record<string, boolean>;
  flags: Record<string, MockedFeatureFlag>;
};

const MOCKED_FEATURE_FLAG_PATHS = new Set(["/flags", "/flags/"]);

export function mockedFeatureFlagsPayload(
  method: string,
  pathname: string,
  featureFlags: Record<string, boolean>
): MockedFeatureFlagsResponse | undefined {
  if (method !== "POST" || !MOCKED_FEATURE_FLAG_PATHS.has(pathname)) {
    return undefined;
  }

  return {
    errorsWhileComputingFlags: false,
    featureFlagPayloads: {},
    featureFlags,
    flags: Object.fromEntries(
      Object.entries(featureFlags).map(([key, enabled]) => [
        key,
        { enabled, metadata: {}, variant: null },
      ])
    ),
  };
}

export function isMockedFeatureFlagsRoute(url: URL): boolean {
  return MOCKED_FEATURE_FLAG_PATHS.has(url.pathname);
}
const ONBOARDING_PATHNAME = "/onboarding";
const GUIDED_ONBOARDING_SNAPSHOT_PATHNAME = "/onboarding/guided/snapshot";
const TEAMS_PATHNAME = "/teams";
const USERS_PATHNAME = "/users";

export async function installDeterministicTeamsFixture(
  page: Page
): Promise<void> {
  await page.route(
    (url) => url.pathname === TEAMS_PATHNAME,
    async (route) => {
      const request = route.request();
      if (request.method() !== "GET") {
        await route.fallback();
        return;
      }

      await route.fulfill({
        body: JSON.stringify({ success: true, data: SYNTHETIC_TEAMS }),
        contentType: "application/json",
        status: 200,
      });
    }
  );
}

export async function installAuthenticatedShellFixture(
  page: Page,
  input: { user: unknown }
): Promise<void> {
  await installDeterministicTeamsFixture(page);

  await page.route(
    (url) => url.pathname === USERS_PATHNAME,
    async (route) => {
      const request = route.request();
      if (request.method() !== "GET") {
        await route.fallback();
        return;
      }

      await route.fulfill({
        body: JSON.stringify({ data: [input.user], success: true }),
        contentType: "application/json",
        status: 200,
      });
    }
  );

  await installSettledOnboardingFixture(page);
}

export async function installSettledOnboardingFixture(
  page: Page
): Promise<void> {
  const snapshot: GuidedOnboardingSnapshot = {
    attemptId: "attempt-e2e-settled",
    context: {
      accountProvider: null,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: true,
      githubConnected: true,
      membership: OrganizationMembership.FirstUser,
      organizationHasSyncedSessionData: KnownFlag.Yes,
      teamInvited: true,
      tourCompleted: true,
    },
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision: 1,
    state: serializeOnboardingState({
      accountProvider: null,
      history: [
        OnboardingPhase.DashboardAvailable,
        OnboardingPhase.DashboardTour,
      ],
      organizationEstablished: true,
      phase: OnboardingPhase.Ready,
      resuming: false,
    }),
  };
  await page.route(
    (url) =>
      url.pathname === ONBOARDING_PATHNAME ||
      url.pathname === GUIDED_ONBOARDING_SNAPSHOT_PATHNAME,
    async (route) => {
      const request = route.request();
      if (request.method() !== "GET") {
        await route.fallback();
        return;
      }

      await route.fulfill({
        body: JSON.stringify({
          data:
            new URL(request.url()).pathname ===
            GUIDED_ONBOARDING_SNAPSHOT_PATHNAME
              ? snapshot
              : {
                  checklist: [],
                  checklistDismissed: true,
                  wizardCompleted: true,
                },
          success: true,
        }),
        contentType: "application/json",
        status: 200,
      });
    }
  );
}

export async function installMockedFeatureFlags(
  page: Page,
  featureFlags: Record<string, boolean>
): Promise<void> {
  await page.addInitScript(
    ({ flags, storageKey }) => {
      globalThis.localStorage.setItem(storageKey, JSON.stringify(flags));
    },
    { flags: featureFlags, storageKey: FEATURE_FLAGS_STORAGE_KEY }
  );

  await page.route(isMockedFeatureFlagsRoute, async (route) => {
    const request = route.request();
    const payload = mockedFeatureFlagsPayload(
      request.method(),
      new URL(request.url()).pathname,
      featureFlags
    );
    if (payload === undefined) {
      await route.fallback();
      return;
    }

    await route.fulfill({
      body: JSON.stringify(payload),
      contentType: "application/json",
      status: 200,
    });
  });
}

export async function gotoMockedShell(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await waitForClerkUser(page);
}
