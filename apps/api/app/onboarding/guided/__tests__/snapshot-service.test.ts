import { listPendingOnboardingSteps } from "@repo/api/src/types/onboarding-completion";
import {
  KnownFlag,
  PendingOnboardingStep,
} from "@repo/api/src/types/onboarding-phase";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  getUserExternalAccountProviders: vi.fn(),
  organizationHasSyncedSessionData: vi.fn(),
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: mocks.withDb,
}));

vi.mock("@/lib/auth/clerk-service", () => ({
  clerkService: {
    getUserExternalAccountProviders: mocks.getUserExternalAccountProviders,
  },
}));

vi.mock("@/app/agent-sessions/organization-synced-session-data", () => ({
  organizationHasSyncedSessionData: mocks.organizationHasSyncedSessionData,
}));

import {
  ONBOARDING_STATE_VERSION,
  OnboardingRestoreOutcome,
  type PersistedOnboardingState,
  restoreOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  AccountProvider,
  AccountStatus,
  OnboardingHost,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import { GitHubInstallationStatus } from "@repo/database";
import {
  createGuidedOnboardingDb,
  type GuidedOnboardingDb,
  type GuidedOnboardingSeed,
} from "@/__tests__/support/onboarding-guided/guided-onboarding.test-db";
import {
  attemptRow,
  CLERK_USER_A,
  computeTargetRow,
  currentEraOnboardedOrganizationRow,
  currentEraOrganizationRow,
  EXPERIENCE_VARIANT,
  githubUserConnectionRow,
  installationRow,
  ORG_A,
  ORG_B,
  onboardedOrganizationRow,
  organizationRow,
  PRE_FOLD_ATTEMPT_CREATED_AT,
  persistedAccountState,
  persistedDownloadDesktopState,
  persistedPostResumeDashboardState,
  persistedResumedConnectGitHubState,
  projectRow,
  teamRow,
  USER_A,
  USER_A_TEAMMATE,
  userRow,
} from "@/__tests__/support/onboarding-guided/guided-onboarding.test-fixtures";
import { guidedOnboardingSnapshotService } from "../snapshot-service";

const INVITES_SENT_AT = "2026-08-01T00:00:00.000Z";

function install(seed: GuidedOnboardingSeed = {}): GuidedOnboardingDb {
  const db = createGuidedOnboardingDb({
    users: [userRow(USER_A, ORG_A)],
    organizations: [organizationRow(ORG_A)],
    ...seed,
  });
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db.client)
  );
  return db;
}

function read(host: OnboardingHost = OnboardingHost.Web) {
  return guidedOnboardingSnapshotService.getSnapshot({
    organizationId: ORG_A,
    userId: USER_A,
    clerkUserId: CLERK_USER_A,
    host,
  });
}

describe("guidedOnboardingSnapshotService.getSnapshot", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUserExternalAccountProviders.mockResolvedValue([]);
    mocks.organizationHasSyncedSessionData.mockResolvedValue(KnownFlag.No);
  });

  it("reports a first run without creating a row", async () => {
    const db = install();

    const snapshot = await read();

    expect(snapshot.attemptId).toBeNull();
    expect(snapshot.context.githubDataConnectionStatusMeasured).toBe(true);
    expect(snapshot.revision).toBe(0);
    expect(snapshot.experienceVariant).toBeNull();
    expect(snapshot.restoreOutcome).toBe(OnboardingRestoreOutcome.Absent);
    expect(snapshot.state.phase).toBe(OnboardingPhase.Welcome);
    expect(db.attempts).toHaveLength(0);
    expect(db.delegates.onboardingAttempt.writes).toHaveLength(0);
  });

  it("returns the persisted run and its compare-and-swap token", async () => {
    install({
      attempts: [attemptRow({ id: "attempt-1", revision: 7 })],
    });

    const snapshot = await read();

    expect(snapshot.attemptId).toBe("attempt-1");
    expect(snapshot.revision).toBe(7);
    expect(snapshot.experienceVariant).toBe(EXPERIENCE_VARIANT);
    expect(snapshot.restoreOutcome).toBe(OnboardingRestoreOutcome.Restored);
    expect(snapshot.state).toEqual(persistedAccountState());
  });

  it("recovers an unreadable persisted state to a FRESH run, never a finished one", async () => {
    install({
      attempts: [
        attemptRow({
          id: "attempt-1",
          state: { ...persistedAccountState(), somethingNewer: true },
        }),
      ],
    });

    const snapshot = await read();

    expect(snapshot.restoreOutcome).toBe(OnboardingRestoreOutcome.Unreadable);
    expect(snapshot.state.phase).toBe(OnboardingPhase.Welcome);
    expect(snapshot.state.history).toEqual([]);
    expect(snapshot.state.organizationEstablished).toBe(false);
  });

  it("recovers a state whose version this build cannot read", async () => {
    install({
      attempts: [
        attemptRow({
          id: "attempt-1",
          state: { ...persistedAccountState(), version: 99 },
        }),
      ],
    });

    const snapshot = await read();

    expect(snapshot.restoreOutcome).toBe(OnboardingRestoreOutcome.Unreadable);
    expect(snapshot.state.phase).toBe(OnboardingPhase.Welcome);
  });

  it("recovers a Web-only phase read on Desktop", async () => {
    install({
      attempts: [
        attemptRow({ id: "attempt-1", state: persistedDownloadDesktopState() }),
      ],
    });

    const onWeb = await read(OnboardingHost.Web);
    const onDesktop = await read(OnboardingHost.Desktop);

    expect(onWeb.restoreOutcome).toBe(OnboardingRestoreOutcome.Restored);
    expect(onWeb.state.phase).toBe(OnboardingPhase.DownloadDesktop);
    expect(onDesktop.restoreOutcome).toBe(
      OnboardingRestoreOutcome.UnreachableOnHost
    );
    expect(onDesktop.state.phase).toBe(OnboardingPhase.Welcome);
  });
});

describe("guidedOnboardingSnapshotService.getSnapshot — guard inputs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUserExternalAccountProviders.mockResolvedValue([]);
    mocks.organizationHasSyncedSessionData.mockResolvedValue(KnownFlag.No);
  });

  it("derives membership from the active member count", async () => {
    install({
      users: [userRow(USER_A, ORG_A), userRow(USER_A_TEAMMATE, ORG_A)],
    });

    const snapshot = await read();

    expect(snapshot.context.membership).toBe(
      OrganizationMembership.ExistingMember
    );
  });

  it("reports the organization's first user as an existing member once a teammate is active", async () => {
    install({
      users: [userRow(USER_A, ORG_A), userRow(USER_A_TEAMMATE, ORG_A)],
      attempts: [
        attemptRow({ id: "attempt-1", state: persistedDownloadDesktopState() }),
      ],
    });

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.DownloadDesktop);
    expect(snapshot.context.membership).toBe(
      OrganizationMembership.ExistingMember
    );
  });

  it("ignores a deactivated member for membership", async () => {
    install({
      users: [userRow(USER_A, ORG_A), userRow(USER_A_TEAMMATE, ORG_A, false)],
    });

    const snapshot = await read();

    expect(snapshot.context.membership).toBe(OrganizationMembership.FirstUser);
  });

  it("does not claim teamInvited from the active member count", async () => {
    install({
      users: [userRow(USER_A, ORG_A), userRow(USER_A_TEAMMATE, ORG_A)],
      attempts: [attemptRow({ id: "attempt-1" })],
    });

    const snapshot = await read();

    expect(snapshot.context.membership).toBe(
      OrganizationMembership.ExistingMember
    );
    expect(snapshot.context.teamInvited).toBe(false);
  });

  it("does not claim teamInvited from the organization's invites-sent record", async () => {
    install({
      organizations: [organizationRow(ORG_A, INVITES_SENT_AT)],
      attempts: [attemptRow({ id: "attempt-1" })],
    });

    const snapshot = await read();

    expect(snapshot.context.teamInvited).toBe(false);
  });

  it("reports teamInvited from this reader's own run marker", async () => {
    install({
      attempts: [attemptRow({ id: "attempt-1", invitesSentAt: new Date() })],
    });

    const snapshot = await read();

    expect(snapshot.context.membership).toBe(OrganizationMembership.FirstUser);
    expect(snapshot.context.teamInvited).toBe(true);
  });

  it("leaves the invite step outstanding for a reader who has not sent invitations", async () => {
    install({
      users: [userRow(USER_A, ORG_A), userRow(USER_A_TEAMMATE, ORG_A)],
      attempts: [attemptRow({ id: "attempt-1" })],
    });

    const snapshot = await read();

    expect(
      listPendingOnboardingSteps({
        ...snapshot.context,
        analysisStarted: true,
        host: OnboardingHost.Web,
        organizationActive: KnownFlag.Unknown,
        syncConsentRecorded: KnownFlag.No,
      })
    ).toContain(PendingOnboardingStep.InviteTeam);
  });

  it("takes the invite step off the checklist of a reader whose completed run was backfilled", async () => {
    const completedAt = new Date("2026-09-25T00:00:00.000Z");
    install({
      users: [userRow(USER_A, ORG_A), userRow(USER_A_TEAMMATE, ORG_A)],
      attempts: [
        attemptRow({
          id: "attempt-1",
          completedAt,
          invitesSentAt: completedAt,
        }),
      ],
    });

    const snapshot = await read();

    expect(snapshot.context.teamInvited).toBe(true);
    expect(
      listPendingOnboardingSteps({
        ...snapshot.context,
        analysisStarted: true,
        host: OnboardingHost.Web,
        organizationActive: KnownFlag.Unknown,
        syncConsentRecorded: KnownFlag.No,
      })
    ).not.toContain(PendingOnboardingStep.InviteTeam);
  });

  it("keeps the invite step for a reader whose run has not completed", async () => {
    install({
      users: [userRow(USER_A, ORG_A), userRow(USER_A_TEAMMATE, ORG_A)],
      attempts: [attemptRow({ id: "attempt-1", completedAt: null })],
    });

    const snapshot = await read();

    expect(snapshot.context.teamInvited).toBe(false);
    expect(
      listPendingOnboardingSteps({
        ...snapshot.context,
        analysisStarted: true,
        host: OnboardingHost.Web,
        organizationActive: KnownFlag.Unknown,
        syncConsentRecorded: KnownFlag.No,
      })
    ).toContain(PendingOnboardingStep.InviteTeam);
  });

  it("still offers the invite step to a reader with no run, in an established org", async () => {
    install({
      attempts: [],
      users: [userRow(USER_A, ORG_A), userRow(USER_A_TEAMMATE, ORG_A)],
      teams: [{ id: "team-1", organizationId: ORG_A }],
      projects: [{ id: "project-1", organizationId: ORG_A }],
    });

    const snapshot = await read();

    expect(snapshot.attemptId).toBeNull();
    expect(snapshot.state.phase).toBe(OnboardingPhase.Ready);
    expect(snapshot.context.teamInvited).toBe(false);
    expect(
      listPendingOnboardingSteps({
        ...snapshot.context,
        analysisStarted: true,
        host: OnboardingHost.Web,
        organizationActive: KnownFlag.Unknown,
        syncConsentRecorded: KnownFlag.No,
      })
    ).toContain(PendingOnboardingStep.InviteTeam);
  });

  it("takes the invite step off an existing reader the backfill gave a run row", async () => {
    const backfilledAt = new Date("2026-09-30T18:00:00.000Z");
    install({
      users: [userRow(USER_A, ORG_A), userRow(USER_A_TEAMMATE, ORG_A)],
      teams: [{ id: "team-1", organizationId: ORG_A }],
      projects: [{ id: "project-1", organizationId: ORG_A }],
      attempts: [
        attemptRow({
          id: "attempt-backfilled",
          revision: 0,
          state: {
            version: 1,
            phase: OnboardingPhase.Ready,
            history: [OnboardingPhase.DashboardAvailable],
            accountProvider: null,
            resuming: false,
            organizationEstablished: true,
          },
          invitesSentAt: backfilledAt,
          createdAt: backfilledAt,
        }),
      ],
    });

    const snapshot = await read();

    expect(snapshot.restoreOutcome).toBe(OnboardingRestoreOutcome.Restored);
    expect(snapshot.state.phase).toBe(OnboardingPhase.Ready);
    expect(snapshot.context.teamInvited).toBe(true);
    expect(
      listPendingOnboardingSteps({
        ...snapshot.context,
        analysisStarted: true,
        host: OnboardingHost.Web,
        organizationActive: KnownFlag.Unknown,
        syncConsentRecorded: KnownFlag.No,
      })
    ).not.toContain(PendingOnboardingStep.InviteTeam);
  });

  it("counts the caller's own active GitHub grant as connected with no installation", async () => {
    install({
      githubUserConnections: [githubUserConnectionRow(ORG_A, USER_A)],
    });

    const snapshot = await read();

    expect(snapshot.context.githubConnected).toBe(true);
  });

  it("does not count another member's grant, a revoked one, or one without repo scope", async () => {
    install({
      users: [userRow(USER_A, ORG_A), userRow(USER_A_TEAMMATE, ORG_A)],
      githubUserConnections: [githubUserConnectionRow(ORG_A, USER_A_TEAMMATE)],
    });
    const teammateOnly = await read();

    install({
      githubUserConnections: [
        githubUserConnectionRow(ORG_A, USER_A, { revokedAt: new Date() }),
      ],
    });
    const revoked = await read();

    install({
      githubUserConnections: [
        githubUserConnectionRow(ORG_A, USER_A, { scopes: ["read:user"] }),
      ],
    });
    const insufficientScope = await read();

    expect(teammateOnly.context.githubConnected).toBe(false);
    expect(revoked.context.githubConnected).toBe(false);
    expect(insufficientScope.context.githubConnected).toBe(false);
  });

  it("reads the GitHub installation once per snapshot, not once per predicate term", async () => {
    const db = install({
      installations: [installationRow(ORG_A)],
      githubUserConnections: [githubUserConnectionRow(ORG_A, USER_A)],
    });

    const snapshot = await read();

    expect(snapshot.context.githubConnected).toBe(true);
    expect(db.delegates.gitHubInstallation.findFirst).toHaveBeenCalledTimes(1);
  });

  it("counts a suspended GitHub installation as connected and no installation as not", async () => {
    install({
      installations: [
        installationRow(ORG_A, GitHubInstallationStatus.SUSPENDED),
      ],
    });
    const connected = await read();

    install({
      installations: [
        installationRow(ORG_A, GitHubInstallationStatus.UNINSTALLED),
      ],
    });
    const uninstalled = await read();

    expect(connected.context.githubConnected).toBe(true);
    expect(uninstalled.context.githubConnected).toBe(false);
  });

  it("ignores the cloud sentinel compute target for desktopAppDownloaded", async () => {
    install({
      computeTargets: [computeTargetRow(ORG_A, USER_A, true)],
    });
    const sentinelOnly = await read();

    install({ computeTargets: [computeTargetRow(ORG_A, USER_A)] });
    const realDevice = await read();

    expect(sentinelOnly.context.desktopAppDownloaded).toBe(false);
    expect(realDevice.context.desktopAppDownloaded).toBe(true);
  });

  it("reports desktopSyncSucceeded only for the reader's own target with an accepted sync", async () => {
    const SYNCED_AT = new Date("2026-12-01T00:00:00.000Z");
    install({ computeTargets: [computeTargetRow(ORG_A, USER_A)] });
    const neverSynced = await read();
    install({
      computeTargets: [
        computeTargetRow(ORG_A, USER_A_TEAMMATE, false, SYNCED_AT),
      ],
    });
    const teammateSynced = await read();
    install({
      computeTargets: [computeTargetRow(ORG_A, USER_A, false, SYNCED_AT)],
    });
    const ownSynced = await read();

    expect("desktopSyncSucceeded" in neverSynced.context).toBe(false);
    expect("desktopSyncSucceeded" in teammateSynced.context).toBe(false);
    expect(ownSynced.context.desktopSyncSucceeded).toBe(true);
  });

  it("asks the one own-target read to put a synced machine first", async () => {
    const db = install({ computeTargets: [computeTargetRow(ORG_A, USER_A)] });

    await read();

    expect(db.delegates.computeTarget.findFirst).toHaveBeenCalledOnce();
    expect(db.delegates.computeTarget.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: {
          lastAgentSessionSyncSucceededAt: { sort: "desc", nulls: "last" },
        },
      })
    );
  });

  it("does not tick desktopAppDownloaded from a teammate's install", async () => {
    install({
      computeTargets: [computeTargetRow(ORG_A, USER_A_TEAMMATE)],
    });

    const snapshot = await read();

    expect(snapshot.context.desktopAppDownloaded).toBe(false);
  });

  it("honours the download marker before the device has registered", async () => {
    install({
      attempts: [
        attemptRow({ id: "attempt-1", desktopDownloadedAt: new Date() }),
      ],
    });

    const snapshot = await read();

    expect(snapshot.context.desktopAppDownloaded).toBe(true);
  });

  it("reads tourCompleted from the run's own marker", async () => {
    install({ attempts: [attemptRow({ id: "attempt-1" })] });
    const untouched = await read();

    install({
      attempts: [attemptRow({ id: "attempt-1", tourCompletedAt: new Date() })],
    });
    const marked = await read();

    expect(untouched.context.tourCompleted).toBe(false);
    expect(marked.context.tourCompleted).toBe(true);
  });

  it("reports an established account even after the run skipped the step", async () => {
    install({
      attempts: [attemptRow({ id: "attempt-1", accountSkippedAt: new Date() })],
    });

    const desktop = await read(OnboardingHost.Desktop);

    const checklist = listPendingOnboardingSteps({
      ...desktop.context,
      analysisStarted: true,
      host: OnboardingHost.Desktop,
      organizationActive: KnownFlag.Unknown,
      syncConsentRecorded: KnownFlag.No,
    });

    expect(checklist).not.toContain(PendingOnboardingStep.CreateAccount);
    expect(checklist[0]).toBe(PendingOnboardingStep.ConnectGitHub);
    expect(desktop.context.accountStatus).toBe(AccountStatus.Established);
  });

  it("maps Clerk's OAuth providers onto the account provider, GitHub first", async () => {
    install();
    mocks.getUserExternalAccountProviders.mockResolvedValue([
      "oauth_google",
      "oauth_github",
    ]);
    const both = await read();

    mocks.getUserExternalAccountProviders.mockResolvedValue(["oauth_google"]);
    const googleOnly = await read();

    mocks.getUserExternalAccountProviders.mockResolvedValue(["oauth_gitlab"]);
    const unknownProvider = await read();

    mocks.getUserExternalAccountProviders.mockResolvedValue(["oauth_email"]);
    const emailProvider = await read();

    expect(both.context.accountProvider).toBe(AccountProvider.GitHub);
    expect(googleOnly.context.accountProvider).toBe(AccountProvider.Google);
    expect(unknownProvider.context.accountProvider).toBeNull();
    expect(emailProvider.context.accountProvider).toBeNull();
  });

  it("preserves the stored email account action across snapshot refreshes", async () => {
    install({
      attempts: [
        attemptRow({
          id: "attempt-1",
          state: {
            ...persistedAccountState(),
            accountProvider: AccountProvider.Email,
          },
        }),
      ],
    });
    mocks.getUserExternalAccountProviders.mockResolvedValue(["oauth_email"]);

    const snapshot = await read();

    expect(snapshot.state.accountProvider).toBe(AccountProvider.Email);
    expect(snapshot.context.accountProvider).toBe(AccountProvider.Email);
  });
});

describe("guidedOnboardingSnapshotService.getSnapshot — already onboarded", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUserExternalAccountProviders.mockResolvedValue([]);
    mocks.organizationHasSyncedSessionData.mockResolvedValue(KnownFlag.No);
  });

  it("reports a settled run for an organization that completed the wizard", async () => {
    const db = install({ organizations: [onboardedOrganizationRow(ORG_A)] });

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.Ready);
    expect(snapshot.restoreOutcome).toBe(OnboardingRestoreOutcome.Absent);
    expect(db.attempts).toHaveLength(0);
    expect(snapshot.attemptId).toBeNull();
  });

  it("reports a settled run for a legacy organization with no wizard record", async () => {
    install({
      organizations: [organizationRow(ORG_A)],
      projects: [projectRow(ORG_A)],
      teams: [teamRow(ORG_A)],
    });

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.Ready);
  });

  it("does not treat teams alone, or projects alone, as onboarding", async () => {
    install({
      organizations: [organizationRow(ORG_A)],
      teams: [teamRow(ORG_A)],
    });
    const teamsOnly = await read();

    install({
      organizations: [organizationRow(ORG_A)],
      projects: [projectRow(ORG_A)],
    });
    const projectsOnly = await read();

    expect(teamsOnly.state.phase).toBe(OnboardingPhase.Welcome);
    expect(projectsOnly.state.phase).toBe(OnboardingPhase.Welcome);
  });

  it("does not count another organization's teams and projects", async () => {
    install({
      organizations: [organizationRow(ORG_A)],
      projects: [projectRow(ORG_B)],
      teams: [teamRow(ORG_B)],
    });

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.Welcome);
  });

  it("settles a run already parked on a blocking phase", async () => {
    const db = install({
      attempts: [
        attemptRow({
          id: "attempt-1",
          revision: 4,
          createdAt: PRE_FOLD_ATTEMPT_CREATED_AT,
        }),
      ],
      organizations: [onboardedOrganizationRow(ORG_A)],
    });

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.Ready);
    expect(db.delegates.onboardingAttempt.writes).toHaveLength(0);
    expect(snapshot.revision).toBe(4);
  });

  it("settles a live run the reading host cannot restore", async () => {
    install({
      attempts: [
        attemptRow({
          id: "attempt-1",
          state: persistedDownloadDesktopState(),
        }),
      ],
      organizations: [onboardedOrganizationRow(ORG_A)],
    });

    const snapshot = await read(OnboardingHost.Desktop);

    expect(snapshot.restoreOutcome).toBe(
      OnboardingRestoreOutcome.UnreachableOnHost
    );
    expect(snapshot.state.phase).toBe(OnboardingPhase.Ready);
  });

  it("keeps a live run the fold used to hide at the step it stopped on", async () => {
    install({
      attempts: [
        attemptRow({
          id: "attempt-1",
          state: persistedOrganizationStepState(
            OnboardingPhase.ChooseOrganization
          ),
        }),
      ],
      organizations: [onboardedOrganizationRow(ORG_A)],
    });

    const snapshot = await read(OnboardingHost.Desktop);

    expect(snapshot.state.phase).toBe(OnboardingPhase.ChooseOrganization);
  });

  it("keeps a live run an ISS-10624-era Desktop build stored in its own order", async () => {
    install({
      attempts: [
        attemptRow({
          id: "attempt-1",
          state: persistedOrganizationStepState(
            OnboardingPhase.ChooseOrganization,
            [
              OnboardingPhase.Welcome,
              OnboardingPhase.SyncPolicy,
              OnboardingPhase.SessionDiscovery,
              OnboardingPhase.Account,
            ]
          ),
        }),
      ],
      organizations: [onboardedOrganizationRow(ORG_A)],
    });

    const snapshot = await read(OnboardingHost.Desktop);

    expect(snapshot.restoreOutcome).toBe(OnboardingRestoreOutcome.Restored);
    expect(snapshot.state.phase).toBe(OnboardingPhase.ChooseOrganization);
  });

  it("reads a live CreateOrganization run as that step done on Web too", async () => {
    install({
      attempts: [
        attemptRow({
          id: "attempt-1",
          state: persistedOrganizationStepState(
            OnboardingPhase.CreateOrganization,
            [OnboardingPhase.Welcome]
          ),
        }),
      ],
      organizations: [onboardedOrganizationRow(ORG_A)],
    });

    const snapshot = await read(OnboardingHost.Web);

    expect(snapshot.state.phase).toBe(OnboardingPhase.InviteTeam);
    expect(snapshot.state.history).toEqual([
      OnboardingPhase.Welcome,
      OnboardingPhase.CreateOrganization,
    ]);
    expect(
      restoreOnboardingState(snapshot.state, OnboardingHost.Web).outcome
    ).toBe(OnboardingRestoreOutcome.Restored);
  });

  it("does not infer onboarding from teams and projects after the wizard shipped", async () => {
    install({
      organizations: [currentEraOrganizationRow(ORG_A)],
      projects: [projectRow(ORG_A)],
      teams: [teamRow(ORG_A)],
    });

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.Welcome);
  });

  it("folds a post-cutoff organization on the completion marker alone", async () => {
    install({ organizations: [currentEraOnboardedOrganizationRow(ORG_A)] });

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.Ready);
  });

  it("leaves a step resumed from the completion card alone", async () => {
    install({
      attempts: [
        attemptRow({
          id: "attempt-1",
          state: persistedResumedConnectGitHubState(),
        }),
      ],
      organizations: [onboardedOrganizationRow(ORG_A)],
    });

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.ConnectGitHub);
    expect(snapshot.state.resuming).toBe(true);
  });

  it("leaves a finished resumed step on DashboardAvailable", async () => {
    install({
      attempts: [
        attemptRow({
          id: "attempt-1",
          state: persistedPostResumeDashboardState(),
        }),
      ],
      organizations: [onboardedOrganizationRow(ORG_A)],
    });

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.DashboardAvailable);
  });

  it("reports a settled run the CLIENT can restore, not one it recovers to Welcome", async () => {
    install({ organizations: [onboardedOrganizationRow(ORG_A)] });

    const snapshot = await read();
    const restored = restoreOnboardingState(snapshot.state, OnboardingHost.Web);

    expect(restored.outcome).toBe(OnboardingRestoreOutcome.Restored);
    expect(restored.state.phase).toBe(OnboardingPhase.Ready);
  });
});

function persistedOrganizationStepState(
  phase: OnboardingPhase,
  history: OnboardingPhase[] = [
    OnboardingPhase.Welcome,
    OnboardingPhase.SessionDiscovery,
    OnboardingPhase.Account,
  ]
): PersistedOnboardingState {
  return {
    version: ONBOARDING_STATE_VERSION,
    phase,
    history,
    accountProvider: null,
    resuming: false,
    organizationEstablished: false,
  };
}
