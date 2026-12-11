import { KnownFlag } from "@repo/api/src/types/onboarding-phase";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  getUserExternalAccountProviders: vi.fn(),
  organizationHasSyncedSessionData: vi.fn(),
  authContext: {
    clerkOrgId: "clerk-org-a",
    clerkUserId: "clerk_user_a",
    user: { id: "user-a", organizationId: "org-a", clerkId: "clerk_user_a" },
  },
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

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest, context: { params: Promise<unknown> }) =>
      handler(mocks.authContext, request, context?.params),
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
import {
  GUIDED_ONBOARDING_UNREACHABLE_STATE_ERROR,
  type GuidedOnboardingTransitionRequest,
} from "@repo/api/src/types/onboarding-guided";
import type { PersistedOnboardingState } from "@repo/api/src/types/onboarding-persistence";
import {
  OnboardingHost,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase";
import { Status } from "@repo/api/src/types/result";
import {
  createGuidedOnboardingDb,
  type FakeAttemptRow,
  type GuidedOnboardingDb,
} from "@/__tests__/support/onboarding-guided/guided-onboarding.test-db";
import {
  attemptRow,
  CLERK_USER_A,
  ORG_A,
  organizationRow,
  PRE_FOLD_ATTEMPT_CREATED_AT,
  persistedDownloadDesktopState,
  persistedReadyState,
  transitionCommand,
  USER_A,
  userRow,
} from "@/__tests__/support/onboarding-guided/guided-onboarding.test-fixtures";
import {
  expectAccepted,
  expectRejected,
} from "@/__tests__/support/onboarding-guided/guided-onboarding.test-helpers";
import { guidedOnboardingSnapshotService } from "../snapshot-service";
import { POST } from "../transition/route";
import {
  GuidedTransitionOutcome,
  guidedOnboardingTransitionService,
} from "../transition-service";

const ATTEMPT_ID = "attempt-1";
const SEEDED_REVISION = 3;
const ROUTE_PARAMS = { params: Promise.resolve({}) };

function install(state: PersistedOnboardingState, createdAt?: Date) {
  const db = createGuidedOnboardingDb({
    attempts: [
      attemptRow({
        id: ATTEMPT_ID,
        revision: SEEDED_REVISION,
        state,
        ...(createdAt ? { createdAt } : {}),
      }),
    ],
    users: [userRow(USER_A, ORG_A)],
    organizations: [organizationRow(ORG_A)],
  });
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db.client)
  );
  mocks.withDb.tx.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db.client)
  );
  return db;
}

function onlyRow(db: GuidedOnboardingDb): FakeAttemptRow {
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

function readSnapshot() {
  return guidedOnboardingSnapshotService.getSnapshot({
    organizationId: ORG_A,
    userId: USER_A,
    clerkUserId: CLERK_USER_A,
    host: OnboardingHost.Web,
  });
}

function postTransition(body: GuidedOnboardingTransitionRequest) {
  return POST(
    new NextRequest("http://localhost/onboarding/guided/transition", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
    ROUTE_PARAMS
  );
}

function leftDownloadState(
  event:
    | typeof OnboardingEvent.DownloadDesktopApp
    | typeof OnboardingEvent.SkipDownload
    | typeof OnboardingEvent.SkipGitHub = OnboardingEvent.SkipDownload
): GuidedOnboardingTransitionRequest {
  const download = persistedDownloadDesktopState();
  return transitionCommand({
    revision: SEEDED_REVISION,
    event: { type: event },
    state: {
      ...download,
      phase: OnboardingPhase.ConnectGitHub,
      history: [...download.history, OnboardingPhase.DownloadDesktop],
    },
  });
}

function resumedDownloadState(): PersistedOnboardingState {
  return {
    ...persistedDownloadDesktopState(),
    history: [OnboardingPhase.DashboardAvailable],
    resuming: true,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUserExternalAccountProviders.mockResolvedValue([]);
  mocks.organizationHasSyncedSessionData.mockResolvedValue(KnownFlag.No);
});

describe("POST /onboarding/guided/transition — download step", () => {
  it("refuses SkipDownload with the 400 error shape and leaves the snapshot unchanged", async () => {
    const db = install(persistedDownloadDesktopState());
    const before = await readSnapshot();

    const response = await postTransition(leftDownloadState());

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      success: false,
      error: GUIDED_ONBOARDING_UNREACHABLE_STATE_ERROR,
    });
    expect(db.delegates.onboardingAttempt.writes).toHaveLength(0);
    expect(onlyRow(db).desktopDownloadedAt).toBeNull();
    expect(await readSnapshot()).toEqual(before);
  });
});

describe("leavesDownloadWithoutDownloading, through the service", () => {
  it("accepts DownloadDesktopApp off the step", async () => {
    const db = install(persistedDownloadDesktopState());

    expectAccepted(
      await apply(leftDownloadState(OnboardingEvent.DownloadDesktopApp))
    );

    expect(onlyRow(db).revision).toBe(SEEDED_REVISION + 1);
    expect(onlyRow(db).desktopDownloadedAt).not.toBeNull();
  });

  it("refuses SkipDownload even when the posted state stays on the step", async () => {
    const db = install(persistedDownloadDesktopState());

    const result = await apply(
      transitionCommand({
        revision: SEEDED_REVISION,
        event: { type: OnboardingEvent.SkipDownload },
        state: persistedDownloadDesktopState(),
      })
    );

    expect(expectRejected(result).status).toBe(Status.BadRequest);
    expect(db.delegates.onboardingAttempt.writes).toHaveLength(0);
  });

  it("refuses another event that carries the run past the step", async () => {
    const db = install(persistedDownloadDesktopState());

    const result = await apply(leftDownloadState(OnboardingEvent.SkipGitHub));

    expect(expectRejected(result).status).toBe(Status.BadRequest);
    expect(db.delegates.onboardingAttempt.writes).toHaveLength(0);
  });

  it("refuses a jump from the invite step over the download step", async () => {
    const download = persistedDownloadDesktopState();
    const db = install({
      ...download,
      phase: OnboardingPhase.InviteTeam,
      history: download.history.slice(0, -1),
    });

    const result = await apply(leftDownloadState(OnboardingEvent.SkipGitHub));

    expect(expectRejected(result).status).toBe(Status.BadRequest);
    expect(db.delegates.onboardingAttempt.writes).toHaveLength(0);
  });

  it("refuses a move off the step to a phase with no history behind it", async () => {
    const db = install(persistedDownloadDesktopState());

    const result = await apply(
      transitionCommand({
        revision: SEEDED_REVISION,
        event: { type: OnboardingEvent.SkipGitHub },
        state: {
          ...persistedDownloadDesktopState(),
          phase: OnboardingPhase.DashboardAvailable,
          history: [],
        },
      })
    );

    expect(expectRejected(result).status).toBe(Status.BadRequest);
    expect(db.delegates.onboardingAttempt.writes).toHaveLength(0);
  });

  it("accepts Back onto the previous wizard step", async () => {
    const download = persistedDownloadDesktopState();
    const db = install(download);

    expectAccepted(
      await apply(
        transitionCommand({
          revision: SEEDED_REVISION,
          event: { type: OnboardingEvent.Back },
          state: {
            ...download,
            phase: OnboardingPhase.InviteTeam,
            history: download.history.slice(0, -1),
          },
        })
      )
    );

    expect(onlyRow(db).revision).toBe(SEEDED_REVISION + 1);
  });

  it("refuses Back from a resumed download step to the Dashboard", async () => {
    const db = install(resumedDownloadState());

    const result = await apply(
      transitionCommand({
        revision: SEEDED_REVISION,
        event: { type: OnboardingEvent.Back },
        state: {
          ...resumedDownloadState(),
          phase: OnboardingPhase.DashboardAvailable,
          history: [],
          resuming: false,
        },
      })
    );

    expect(expectRejected(result).status).toBe(Status.BadRequest);
    expect(db.delegates.onboardingAttempt.writes).toHaveLength(0);
  });

  it.each([OnboardingEvent.SkipGitHub, OnboardingEvent.SkipDownload] as const)(
    "answers a stale %s with the conflict it reconciles from",
    async (event) => {
      install(persistedDownloadDesktopState());

      const result = await apply({
        ...leftDownloadState(event),
        revision: SEEDED_REVISION - 1,
      });

      expect(expectRejected(result).status).toBe(Status.Conflict);
    }
  );

  it("replays a SkipDownload that landed before the gate shipped", async () => {
    const landed = leftDownloadState();
    const db = install(landed.state);
    const row = onlyRow(db);
    row.revision = SEEDED_REVISION + 1;
    row.lastCommandId = landed.commandId;

    expect(expectAccepted(await apply(landed)).outcome).toBe(
      GuidedTransitionOutcome.Replayed
    );
    expect(onlyRow(db).revision).toBe(SEEDED_REVISION + 1);
  });

  it("refuses a Back that lands on the previous step with a rewritten history", async () => {
    const download = persistedDownloadDesktopState();
    const db = install(download);

    const result = await apply(
      transitionCommand({
        revision: SEEDED_REVISION,
        event: { type: OnboardingEvent.Back },
        state: {
          ...download,
          phase: OnboardingPhase.InviteTeam,
          history: [OnboardingPhase.Welcome],
        },
      })
    );

    expect(expectRejected(result).status).toBe(Status.BadRequest);
    expect(db.delegates.onboardingAttempt.writes).toHaveLength(0);
  });

  it("lets Desktop continue a run parked on the step, since only Web draws it", async () => {
    const db = install(persistedDownloadDesktopState());

    expectAccepted(
      await apply(
        transitionCommand({
          revision: SEEDED_REVISION,
          host: OnboardingHost.Desktop,
          event: { type: OnboardingEvent.Start },
          state: {
            ...persistedDownloadDesktopState(),
            phase: OnboardingPhase.SessionDiscovery,
            history: [OnboardingPhase.Welcome],
            organizationEstablished: false,
          },
        })
      )
    );

    expect(onlyRow(db).revision).toBe(SEEDED_REVISION + 1);
  });

  it("refuses an invite-step exit to the Dashboard that leaves the step out of history", async () => {
    const download = persistedDownloadDesktopState();
    const db = install({
      ...download,
      phase: OnboardingPhase.InviteTeam,
      history: download.history.slice(0, -1),
    });

    const result = await apply(
      transitionCommand({
        revision: SEEDED_REVISION,
        event: { type: OnboardingEvent.SkipInvitations },
        state: {
          ...download,
          phase: OnboardingPhase.DashboardAvailable,
          history: download.history,
        },
      })
    );

    expect(expectRejected(result).status).toBe(Status.BadRequest);
    expect(db.delegates.onboardingAttempt.writes).toHaveLength(0);
  });

  it("refuses a first transition that walks past the step", async () => {
    const db = install(persistedDownloadDesktopState());
    db.attempts.length = 0;

    const download = persistedDownloadDesktopState();
    const result = await apply(
      transitionCommand({
        revision: 0,
        event: { type: OnboardingEvent.SkipInvitations },
        state: {
          ...download,
          phase: OnboardingPhase.DashboardAvailable,
          history: download.history,
        },
      })
    );

    expect(expectRejected(result).status).toBe(Status.BadRequest);
    expect(db.attempts).toHaveLength(0);
  });

  it("lets a run stored on the GitHub step before the gate existed finish", async () => {
    const download = persistedDownloadDesktopState();
    const db = install({
      ...download,
      phase: OnboardingPhase.ConnectGitHub,
    });

    expectAccepted(
      await apply(
        transitionCommand({
          revision: SEEDED_REVISION,
          event: { type: OnboardingEvent.SkipGitHub },
          state: {
            ...download,
            phase: OnboardingPhase.DashboardAvailable,
            history: [...download.history, OnboardingPhase.ConnectGitHub],
          },
        })
      )
    );

    expect(onlyRow(db).revision).toBe(SEEDED_REVISION + 1);
  });

  it("leaves a pre-fold row on the step alone, since its reader may be shown the settled run", async () => {
    const db = install(
      persistedDownloadDesktopState(),
      PRE_FOLD_ATTEMPT_CREATED_AT
    );

    expectAccepted(
      await apply(
        transitionCommand({
          revision: SEEDED_REVISION,
          event: { type: OnboardingEvent.FinishTour },
          state: persistedReadyState(),
        })
      )
    );

    expect(onlyRow(db).revision).toBe(SEEDED_REVISION + 1);
  });
});
