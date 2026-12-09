/**
 * ISS-14953 (PRD-856 A1.1): a first user leaves the Web download step only when
 * their organization has a synced SESSION. Membership and the session measure
 * are read from the database by the service, never from the posted state.
 * Driven through the real service against the shared Prisma-semantics double, so
 * a refusal is proved by the row it did not move.
 */

import { KnownFlag } from "@repo/api/src/types/onboarding-phase";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  getUserExternalAccountProviders: vi.fn(),
  organizationHasSyncedSessionData: vi.fn(),
  resolveOnboardingSyncImprovements: vi.fn(),
}));

vi.mock("../sync-improvements-gate", () => ({
  resolveOnboardingSyncImprovements: mocks.resolveOnboardingSyncImprovements,
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: mocks.withDb,
}));

vi.mock("@repo/observability/log", () => ({
  log: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    flush: vi.fn(async () => undefined),
  },
}));

vi.mock("@/lib/auth/clerk-service", () => ({
  clerkService: {
    getUserExternalAccountProviders: mocks.getUserExternalAccountProviders,
  },
}));

vi.mock("@/app/agent-sessions/organization-synced-session-data", () => ({
  organizationHasSyncedSessionData: mocks.organizationHasSyncedSessionData,
}));

import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import type { GuidedOnboardingTransitionRequest } from "@repo/api/src/types/onboarding-guided";
import type { PersistedOnboardingState } from "@repo/api/src/types/onboarding-persistence";
import {
  OnboardingHost,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase";
import { Status } from "@repo/api/src/types/result";
import {
  createGuidedOnboardingDb,
  type FakeAttemptRow,
  type FakeComputeTargetRow,
  type FakeUserRow,
} from "@/__tests__/support/onboarding-guided/guided-onboarding.test-db";
import {
  attemptRow,
  CLERK_USER_A,
  computeTargetRow,
  ORG_A,
  organizationRow,
  persistedDownloadDesktopState,
  transitionCommand,
  USER_A,
  userRow,
} from "@/__tests__/support/onboarding-guided/guided-onboarding.test-fixtures";
import {
  expectAccepted,
  expectRejected,
} from "@/__tests__/support/onboarding-guided/guided-onboarding.test-helpers";
import { guidedOnboardingTransitionService } from "../transition-service";

const SEEDED_REVISION = 3;
const TEAMMATE = "user-teammate";

function install(
  state: PersistedOnboardingState,
  extraUsers: readonly FakeUserRow[] = [],
  computeTargets: readonly FakeComputeTargetRow[] = []
) {
  const db = createGuidedOnboardingDb({
    attempts: [
      attemptRow({ id: "attempt-1", revision: SEEDED_REVISION, state }),
    ],
    users: [userRow(USER_A, ORG_A), ...extraUsers],
    organizations: [organizationRow(ORG_A)],
    computeTargets: [...computeTargets],
  });
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db.client)
  );
  mocks.withDb.tx.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db.client)
  );
  return db;
}

function onlyRow(db: ReturnType<typeof install>): FakeAttemptRow {
  const row = db.attempts[0];
  if (!row) {
    throw new Error("expected the run to exist");
  }
  return row;
}

function apply(command: GuidedOnboardingTransitionRequest) {
  return guidedOnboardingTransitionService.apply({
    organizationId: ORG_A,
    userId: USER_A,
    clerkUserId: CLERK_USER_A,
    command,
  });
}

function installerClickStaysOnStep(): GuidedOnboardingTransitionRequest {
  return transitionCommand({
    revision: SEEDED_REVISION,
    event: { type: OnboardingEvent.DownloadDesktopApp },
    state: persistedDownloadDesktopState(),
  });
}

function downloadLeavesStep(
  from: PersistedOnboardingState = persistedDownloadDesktopState()
): GuidedOnboardingTransitionRequest {
  return transitionCommand({
    revision: SEEDED_REVISION,
    event: { type: OnboardingEvent.DownloadDesktopApp },
    state: {
      ...from,
      phase: OnboardingPhase.ConnectGitHub,
      history: [...from.history, OnboardingPhase.DownloadDesktop],
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUserExternalAccountProviders.mockResolvedValue([]);
  mocks.organizationHasSyncedSessionData.mockResolvedValue(KnownFlag.No);
  mocks.resolveOnboardingSyncImprovements.mockResolvedValue(true);
});

/**
 * A browser's move off the step that claims the Desktop host, in a state the
 * Desktop host can reach, so only the download gate can refuse it.
 */
function browserClaimingDesktopLeaves(
  type:
    | typeof OnboardingEvent.ConnectGitHub
    | typeof OnboardingEvent.DownloadDesktopApp
) {
  return guidedOnboardingTransitionService.apply({
    organizationId: ORG_A,
    userId: USER_A,
    clerkUserId: CLERK_USER_A,
    command: transitionCommand({
      revision: SEEDED_REVISION,
      event: { type },
      host: OnboardingHost.Desktop,
      state: {
        ...persistedDownloadDesktopState(),
        phase: OnboardingPhase.DashboardAvailable,
        history: [],
      },
    }),
    browserSession: true,
  });
}

describe("with onboarding-sync-improvements off", () => {
  beforeEach(() => {
    mocks.resolveOnboardingSyncImprovements.mockResolvedValue(false);
  });

  it.each([KnownFlag.No, KnownFlag.Unknown])(
    "accepts a DownloadDesktopApp that leaves the step when the measure is %s",
    async (measure) => {
      mocks.organizationHasSyncedSessionData.mockResolvedValue(measure);
      const db = install(persistedDownloadDesktopState());

      expectAccepted(await apply(downloadLeavesStep()));

      expect(onlyRow(db).revision).toBe(SEEDED_REVISION + 1);
    }
  );

  it("asks the gate for the caller's own identity", async () => {
    install(persistedDownloadDesktopState());

    await apply(downloadLeavesStep());

    expect(mocks.resolveOnboardingSyncImprovements).toHaveBeenCalledWith({
      userId: USER_A,
      clerkUserId: CLERK_USER_A,
    });
  });

  it.each([OnboardingEvent.ConnectGitHub, OnboardingEvent.DownloadDesktopApp])(
    "takes a browser caller's claimed Desktop host as posted for %s",
    async (type) => {
      const db = install(persistedDownloadDesktopState());

      expectAccepted(await browserClaimingDesktopLeaves(type));

      expect(onlyRow(db).revision).toBe(SEEDED_REVISION + 1);
    }
  );

  it("still refuses a Web leave that downloads nothing (ISS-14381)", async () => {
    const db = install(persistedDownloadDesktopState());

    const result = await apply({
      ...downloadLeavesStep(),
      event: { type: OnboardingEvent.ConnectGitHub },
    });

    expect(expectRejected(result).status).toBe(Status.BadRequest);
    expect(db.delegates.onboardingAttempt.writes).toHaveLength(0);
  });
});

describe("a reader on the download step before any session has synced", () => {
  it.each([KnownFlag.No, KnownFlag.Unknown])(
    "refuses a DownloadDesktopApp that leaves the step when the measure is %s",
    async (measure) => {
      mocks.organizationHasSyncedSessionData.mockResolvedValue(measure);
      const db = install(persistedDownloadDesktopState());

      const result = await apply(downloadLeavesStep());

      expect(expectRejected(result).status).toBe(Status.BadRequest);
      expect(db.delegates.onboardingAttempt.writes).toHaveLength(0);
      expect(onlyRow(db).desktopDownloadedAt).toBeNull();
    }
  );

  it("records the installer click without leaving the step", async () => {
    const db = install(persistedDownloadDesktopState());

    expectAccepted(await apply(installerClickStaysOnStep()));

    expect(onlyRow(db).revision).toBe(SEEDED_REVISION + 1);
    expect(onlyRow(db).desktopDownloadedAt).not.toBeNull();
    expect(onlyRow(db).state).toMatchObject({
      phase: OnboardingPhase.DownloadDesktop,
    });
  });

  it("refuses a crafted leave composed from the invite step", async () => {
    const download = persistedDownloadDesktopState();
    const db = install({
      ...download,
      phase: OnboardingPhase.InviteTeam,
      history: download.history.slice(0, -1),
    });

    const result = await apply(downloadLeavesStep());

    expect(expectRejected(result).status).toBe(Status.BadRequest);
    expect(db.delegates.onboardingAttempt.writes).toHaveLength(0);
  });

  it("refuses a first transition whose chain hops past the step", async () => {
    const db = install(persistedDownloadDesktopState());
    db.attempts.length = 0;

    const result = await apply({ ...downloadLeavesStep(), revision: 0 });

    expect(expectRejected(result).status).toBe(Status.BadRequest);
    expect(db.attempts).toHaveLength(0);
  });

  it("does not read the session measure for a command that is not a download leave", async () => {
    install(persistedDownloadDesktopState());

    expectAccepted(await apply(installerClickStaysOnStep()));

    expect(mocks.organizationHasSyncedSessionData).toHaveBeenCalledTimes(
      // The post-write snapshot composition reads it once; the gate must not
      // add a second read for a click that stays on the step.
      1
    );
  });
});

describe("the download step once the organization has a synced session", () => {
  it("lets a first user leave", async () => {
    mocks.organizationHasSyncedSessionData.mockResolvedValue(KnownFlag.Yes);
    const db = install(persistedDownloadDesktopState());

    expectAccepted(await apply(downloadLeavesStep()));

    expect(onlyRow(db).revision).toBe(SEEDED_REVISION + 1);
    expect(onlyRow(db).desktopDownloadedAt).not.toBeNull();
  });
});

describe("the download step once the reader's own Desktop has synced with no session", () => {
  const SYNCED_AT = new Date("2026-12-01T00:00:00.000Z");

  it("lets the reader leave when their own target had a sync accepted", async () => {
    const db = install(
      persistedDownloadDesktopState(),
      [],
      [computeTargetRow(ORG_A, USER_A, false, SYNCED_AT)]
    );

    expectAccepted(await apply(downloadLeavesStep()));

    expect(onlyRow(db).revision).toBe(SEEDED_REVISION + 1);
  });

  it("lets the reader leave on their own synced target when the session read is Unknown", async () => {
    mocks.organizationHasSyncedSessionData.mockResolvedValue(KnownFlag.Unknown);
    const db = install(
      persistedDownloadDesktopState(),
      [],
      [computeTargetRow(ORG_A, USER_A, false, SYNCED_AT)]
    );

    expectAccepted(await apply(downloadLeavesStep()));

    expect(onlyRow(db).revision).toBe(SEEDED_REVISION + 1);
  });

  it("holds the reader on a teammate's synced target when the session read is Unknown", async () => {
    mocks.organizationHasSyncedSessionData.mockResolvedValue(KnownFlag.Unknown);
    const db = install(
      persistedDownloadDesktopState(),
      [userRow(TEAMMATE, ORG_A)],
      [computeTargetRow(ORG_A, TEAMMATE, false, SYNCED_AT)]
    );

    const result = await apply(downloadLeavesStep());

    expect(expectRejected(result).status).toBe(Status.BadRequest);
    expect(db.delegates.onboardingAttempt.writes).toHaveLength(0);
  });

  it.each([
    ["a target that never synced", computeTargetRow(ORG_A, USER_A)],
    [
      "a teammate's synced target",
      computeTargetRow(ORG_A, TEAMMATE, false, SYNCED_AT),
    ],
    [
      "the cloud sentinel target",
      computeTargetRow(ORG_A, USER_A, true, SYNCED_AT),
    ],
  ])("still holds the reader with %s", async (_name, target) => {
    const db = install(
      persistedDownloadDesktopState(),
      [userRow(TEAMMATE, ORG_A)],
      [target]
    );

    const result = await apply(downloadLeavesStep());

    expect(expectRejected(result).status).toBe(Status.BadRequest);
    expect(db.delegates.onboardingAttempt.writes).toHaveLength(0);
  });
});

describe("the download step for readers the hold does not cover", () => {
  it("holds an existing member while the organization has no synced session", async () => {
    const db = install(persistedDownloadDesktopState(), [
      userRow(TEAMMATE, ORG_A),
    ]);

    const result = await apply(downloadLeavesStep());

    expect(expectRejected(result).status).toBe(Status.BadRequest);
    expect(db.delegates.onboardingAttempt.writes).toHaveLength(0);
  });

  it("lets an existing member leave once the organization has a synced session", async () => {
    mocks.organizationHasSyncedSessionData.mockResolvedValue(KnownFlag.Yes);
    const db = install(persistedDownloadDesktopState(), [
      userRow(TEAMMATE, ORG_A),
    ]);

    expectAccepted(await apply(downloadLeavesStep()));

    expect(onlyRow(db).revision).toBe(SEEDED_REVISION + 1);
  });

  it("leaves a resumed download step unchanged", async () => {
    const resumed: PersistedOnboardingState = {
      ...persistedDownloadDesktopState(),
      history: [OnboardingPhase.DashboardAvailable],
      resuming: true,
    };
    const db = install(resumed);

    expectAccepted(
      await apply(
        transitionCommand({
          revision: SEEDED_REVISION,
          event: { type: OnboardingEvent.DownloadDesktopApp },
          state: {
            ...resumed,
            phase: OnboardingPhase.DashboardAvailable,
            history: [
              OnboardingPhase.DashboardAvailable,
              OnboardingPhase.DownloadDesktop,
            ],
            resuming: false,
          },
        })
      )
    );

    expect(onlyRow(db).revision).toBe(SEEDED_REVISION + 1);
  });

  it.each([OnboardingEvent.ConnectGitHub, OnboardingEvent.DownloadDesktopApp])(
    "holds a browser caller that claims the Desktop host for %s",
    async (type) => {
      const db = install(persistedDownloadDesktopState());

      const result = await browserClaimingDesktopLeaves(type);

      expect(expectRejected(result).status).toBe(Status.BadRequest);
      expect(db.delegates.onboardingAttempt.writes).toHaveLength(0);
    }
  );

  it("does not hold a Desktop command", async () => {
    const db = install(persistedDownloadDesktopState());

    expectAccepted(
      await apply(
        transitionCommand({
          ...downloadLeavesStep(),
          host: OnboardingHost.Desktop,
          state: {
            ...persistedDownloadDesktopState(),
            phase: OnboardingPhase.DashboardAvailable,
            history: [],
          },
        })
      )
    );

    expect(onlyRow(db).revision).toBe(SEEDED_REVISION + 1);
  });
});
