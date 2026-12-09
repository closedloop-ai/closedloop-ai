import { KnownFlag } from "@repo/api/src/types/onboarding-phase";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  getUserExternalAccountProviders: vi.fn(),
  organizationHasSyncedSessionData: vi.fn(),
  resolveGuidedRequiredPhases: vi.fn(),
  resolveOnboardingSyncImprovements: vi.fn(),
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

vi.mock("../sync-improvements-gate", () => ({
  resolveOnboardingSyncImprovements: mocks.resolveOnboardingSyncImprovements,
}));

vi.mock("../required-phases-gate", () => ({
  resolveGuidedRequiredPhases: mocks.resolveGuidedRequiredPhases,
}));

import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import { serializeOnboardingState } from "@repo/api/src/types/onboarding-persistence";
import {
  isBlockingPhase,
  OnboardingHost,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import {
  createGuidedOnboardingDb,
  type GuidedOnboardingDb,
  type GuidedOnboardingSeed,
} from "@/__tests__/support/onboarding-guided/guided-onboarding.test-db";
import {
  attemptRow,
  CLERK_USER_A,
  currentEraOnboardedOrganizationRow,
  ORG_A,
  onboardedOrganizationRow,
  organizationRow,
  PRE_FOLD_ATTEMPT_CREATED_AT,
  projectRow,
  teamRow,
  transitionCommand,
  USER_A,
  USER_A_TEAMMATE,
  userRow,
} from "@/__tests__/support/onboarding-guided/guided-onboarding.test-fixtures";
import { guidedOnboardingSnapshotService } from "../snapshot-service";
import { guidedOnboardingTransitionService } from "../transition-service";

const GUIDED_RUN_COMPLETED_AT = new Date("2026-09-21T00:00:00.000Z");

function install(seed: GuidedOnboardingSeed = {}): GuidedOnboardingDb {
  const db = createGuidedOnboardingDb({
    users: [userRow(USER_A, ORG_A)],
    organizations: [organizationRow(ORG_A)],
    ...seed,
  });
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db.client)
  );
  mocks.withDb.tx.mockImplementation((callback: (client: unknown) => unknown) =>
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

function gate(enabled: boolean): void {
  mocks.resolveGuidedRequiredPhases.mockResolvedValue(enabled);
}

function freshOrganizationThroughLegacyWizard(): GuidedOnboardingSeed {
  return {
    organizations: [currentEraOnboardedOrganizationRow(ORG_A)],
    projects: [projectRow(ORG_A)],
    teams: [teamRow(ORG_A)],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUserExternalAccountProviders.mockResolvedValue([]);
  mocks.organizationHasSyncedSessionData.mockResolvedValue(KnownFlag.No);
  gate(false);
  mocks.resolveOnboardingSyncImprovements.mockResolvedValue(false);
});

describe("the legacy wizard marker and a fresh guided run", () => {
  it("no longer settles a guided run the reader has never started", async () => {
    gate(true);
    install(freshOrganizationThroughLegacyWizard());

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.Welcome);

    expect(snapshot.context.desktopAppDownloaded).toBe(false);
    expect(snapshot.context.teamInvited).toBe(false);
    expect(snapshot.context.organizationHasSyncedSessionData).toBe(
      KnownFlag.No
    );
  });

  it("settles that same run when the gate is shut", async () => {
    install(freshOrganizationThroughLegacyWizard());

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.Ready);
  });

  it("does not re-onboard a solo organization that is already in use", async () => {
    gate(true);
    mocks.organizationHasSyncedSessionData.mockResolvedValue(KnownFlag.Yes);
    install(freshOrganizationThroughLegacyWizard());

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.Ready);
    expect(isBlockingPhase(snapshot.state.phase)).toBe(false);
    expect(snapshot.state.history).toEqual([
      OnboardingPhase.DashboardAvailable,
    ]);

    expect(snapshot.context.membership).toBe(OrganizationMembership.FirstUser);
  });

  it("withholds the swap on an unreadable synced-data answer", async () => {
    gate(true);
    mocks.organizationHasSyncedSessionData.mockResolvedValue(KnownFlag.Unknown);
    install(freshOrganizationThroughLegacyWizard());

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.Ready);
  });

  it("still settles a run the GUIDED flow itself recorded as complete", async () => {
    gate(true);
    install({
      attempts: [
        attemptRow({
          id: "attempt-1",
          completedAt: GUIDED_RUN_COMPLETED_AT,
          createdAt: PRE_FOLD_ATTEMPT_CREATED_AT,
        }),
      ],
      ...freshOrganizationThroughLegacyWizard(),
    });

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.Ready);
  });

  it("does not settle that run when the guided flow never completed it", async () => {
    gate(true);
    install({
      attempts: [
        attemptRow({ id: "attempt-1", createdAt: PRE_FOLD_ATTEMPT_CREATED_AT }),
      ],
      ...freshOrganizationThroughLegacyWizard(),
    });

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.Account);
  });

  it("walks an existing member of an organization with no synced session through the guided run (ISS-14956)", async () => {
    // PRD-856 A3.3, operator ruling Saffi Hingorani 2026-12-01: an invitee into
    // an organization with no synced session walks the run the way a first user
    // does, so the org-level `wizardCompletedAt` no longer settles them.
    gate(true);
    mocks.resolveOnboardingSyncImprovements.mockResolvedValue(true);
    install({
      users: [userRow(USER_A, ORG_A), userRow(USER_A_TEAMMATE, ORG_A)],
      ...freshOrganizationThroughLegacyWizard(),
    });

    const snapshot = await read();

    expect(snapshot.context.membership).toBe(
      OrganizationMembership.ExistingMember
    );
    expect(snapshot.state.phase).toBe(OnboardingPhase.Welcome);
    expect(isBlockingPhase(snapshot.state.phase)).toBe(true);
  });

  it("settles that existing member on the organization marker with onboarding-sync-improvements off", async () => {
    gate(true);
    install({
      users: [userRow(USER_A, ORG_A), userRow(USER_A_TEAMMATE, ORG_A)],
      ...freshOrganizationThroughLegacyWizard(),
    });

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.Ready);
    expect("downloadSyncHold" in snapshot.context).toBe(false);
  });

  it("reports downloadSyncHold to the client with the flag on", async () => {
    mocks.resolveOnboardingSyncImprovements.mockResolvedValue(true);
    install();

    const snapshot = await read();

    expect(snapshot.context.downloadSyncHold).toBe(true);
    expect(mocks.resolveOnboardingSyncImprovements).toHaveBeenCalledWith({
      userId: USER_A,
      clerkUserId: CLERK_USER_A,
    });
  });

  it("still settles an existing member of an organization with a synced session on the organization marker", async () => {
    gate(true);
    mocks.resolveOnboardingSyncImprovements.mockResolvedValue(true);
    mocks.organizationHasSyncedSessionData.mockResolvedValue(KnownFlag.Yes);
    install({
      users: [userRow(USER_A, ORG_A), userRow(USER_A_TEAMMATE, ORG_A)],
      ...freshOrganizationThroughLegacyWizard(),
    });

    const snapshot = await read();

    expect(snapshot.context.membership).toBe(
      OrganizationMembership.ExistingMember
    );
    expect(snapshot.state.phase).toBe(OnboardingPhase.Ready);
    expect(isBlockingPhase(snapshot.state.phase)).toBe(false);
    expect(snapshot.state.history).toEqual([
      OnboardingPhase.DashboardAvailable,
    ]);
    expect(snapshot.state.organizationEstablished).toBe(true);
  });

  it("keeps settling an existing member on the organization marker when the synced-session read is unknown", async () => {
    gate(true);
    mocks.resolveOnboardingSyncImprovements.mockResolvedValue(true);
    mocks.organizationHasSyncedSessionData.mockResolvedValue(KnownFlag.Unknown);
    install({
      users: [userRow(USER_A, ORG_A), userRow(USER_A_TEAMMATE, ORG_A)],
      ...freshOrganizationThroughLegacyWizard(),
    });

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.Ready);
  });

  it("leaves a pre-cutoff organization on the teams-and-projects inference", async () => {
    gate(true);
    install({
      organizations: [onboardedOrganizationRow(ORG_A)],
      projects: [projectRow(ORG_A)],
      teams: [teamRow(ORG_A)],
    });

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.Ready);
  });
});

describe("the organization step and an organization that already exists", () => {
  it("reports a first run past it, at invitations", async () => {
    gate(true);
    install({
      attempts: [
        attemptRow({
          id: "attempt-1",
          state: serializeOnboardingState({
            accountProvider: null,
            history: [OnboardingPhase.Welcome],
            organizationEstablished: false,
            phase: OnboardingPhase.CreateOrganization,
            resuming: false,
          }),
        }),
      ],
    });

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.InviteTeam);
    expect(snapshot.state.history).toEqual([
      OnboardingPhase.Welcome,
      OnboardingPhase.CreateOrganization,
    ]);
    expect(snapshot.state.organizationEstablished).toBe(true);
  });

  it("does not reverse a Back out of invitations", async () => {
    gate(true);
    install({
      attempts: [
        attemptRow({
          id: "attempt-1",
          state: serializeOnboardingState({
            accountProvider: null,
            history: [OnboardingPhase.Welcome],
            organizationEstablished: true,
            phase: OnboardingPhase.CreateOrganization,
            resuming: false,
          }),
        }),
      ],
    });

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.Welcome);
    expect(snapshot.state.history).toEqual([]);
    expect(snapshot.state.organizationEstablished).toBe(false);
  });

  it("keeps asking for the organization when the gate is shut", async () => {
    install({
      attempts: [
        attemptRow({
          id: "attempt-1",
          state: serializeOnboardingState({
            accountProvider: null,
            history: [OnboardingPhase.Welcome],
            organizationEstablished: false,
            phase: OnboardingPhase.CreateOrganization,
            resuming: false,
          }),
        }),
      ],
    });

    const snapshot = await read();

    expect(snapshot.state.phase).toBe(OnboardingPhase.CreateOrganization);
  });
});

describe("team/project completion, then Start", () => {
  it("reaches invitations rather than the dashboard", async () => {
    gate(true);
    const db = install(freshOrganizationThroughLegacyWizard());

    const first = await read();
    expect(first.state.phase).toBe(OnboardingPhase.Welcome);

    const result = await guidedOnboardingTransitionService.apply({
      organizationId: ORG_A,
      userId: USER_A,
      clerkUserId: CLERK_USER_A,
      command: transitionCommand({
        event: { type: OnboardingEvent.Start },
        revision: first.revision,
        state: serializeOnboardingState({
          accountProvider: null,
          history: [OnboardingPhase.Welcome],
          organizationEstablished: false,
          phase: OnboardingPhase.CreateOrganization,
          resuming: false,
        }),
      }),
    });

    expect(result.ok).toBe(true);
    const next = await read();
    expect(next.state.phase).toBe(OnboardingPhase.InviteTeam);

    expect(next.context.desktopAppDownloaded).toBe(false);
    expect(next.context.teamInvited).toBe(false);
    const row = db.attempts[0];
    expect(row?.desktopDownloadedAt ?? null).toBeNull();
    expect(row?.completedAt ?? null).toBeNull();
    expect(row?.tourCompletedAt ?? null).toBeNull();
  });

  it("goes straight to a settled dashboard run when the gate is shut", async () => {
    install(freshOrganizationThroughLegacyWizard());

    const first = await read();

    expect(first.state.phase).toBe(OnboardingPhase.Ready);
  });

  it("reports an unknown synced-data answer as unknown, not as a measured no", async () => {
    gate(true);
    mocks.organizationHasSyncedSessionData.mockResolvedValue(KnownFlag.Unknown);
    install(freshOrganizationThroughLegacyWizard());

    const snapshot = await read();

    expect(snapshot.context.organizationHasSyncedSessionData).toBe(
      KnownFlag.Unknown
    );
  });
});
