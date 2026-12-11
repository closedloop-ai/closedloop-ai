import { OnboardingAccountMode } from "@repo/api/src/types/onboarding-analytics";
import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import { serializeOnboardingState } from "@repo/api/src/types/onboarding-persistence";
import {
  AccountProvider,
  AccountStatus,
  createInitialOnboardingState,
  KnownFlag,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase";
import { ApiError } from "@repo/app/shared/api/api-error";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubLocalStorage } from "../../../__tests__/local-storage-stub";
import { desktopGuestGuidedOnboardingStorageKey } from "../../dashboard/dashboard-storage-keys";
import { useGuestGuidedOnboardingHandoff } from "../use-guest-guided-onboarding-handoff";
import {
  firstRunServerSnapshot,
  ORG_ID,
  seedDashboardRecord,
  seedGuestRecord,
  seedResumedAccountRecord,
  USER_ID,
} from "./guest-guided-onboarding-handoff-fixtures";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  onDashboardAvailable: vi.fn(),
  useGuidedOnboardingSnapshot: vi.fn(),
  useGuidedOnboardingTransition: vi.fn(),
}));

vi.mock(
  "@repo/app/onboarding/hooks/use-guided-onboarding",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/onboarding/hooks/use-guided-onboarding")
    >()),
    useGuidedOnboardingSnapshot: mocks.useGuidedOnboardingSnapshot,
    useGuidedOnboardingTransition: mocks.useGuidedOnboardingTransition,
  })
);

vi.mock("@repo/app/shared/auth/use-auth-snapshot", () => ({
  useOptionalAuthSnapshot: () => ({
    getToken: () => Promise.resolve(null),
    isLoaded: true,
    orgId: ORG_ID,
    userId: USER_ID,
  }),
}));

beforeEach(() => {
  stubLocalStorage();
  vi.clearAllMocks();
  mocks.useGuidedOnboardingTransition.mockReturnValue({
    isPending: false,
    mutate: mocks.mutate,
  });
  mocks.useGuidedOnboardingSnapshot.mockReturnValue({
    data: firstRunServerSnapshot(),
    isLoading: false,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useGuestGuidedOnboardingHandoff", () => {
  it("offers no run and posts nothing when this install was never a guest", () => {
    const { result } = renderHandoff();

    expect(result.current).toBeUndefined();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("offers no run and posts nothing while no account has settled", () => {
    seedGuestRecord();

    const { result } = renderHandoff({ active: false });

    expect(result.current).toBeUndefined();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("holds the mount as restoring while the handoff is in flight", () => {
    seedGuestRecord();

    const { result } = renderHandoff();

    expect(result.current?.snapshot).toBeNull();
    expect(result.current?.isLoading).toBe(true);
  });

  it("posts the stored guest position against the server's measured context", () => {
    seedGuestRecord();

    renderHandoff();

    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    const [command] = mocks.mutate.mock.calls[0];
    expect(command.snapshot.state.phase).toBe(OnboardingPhase.Account);
    expect(command.snapshot.state.history).toEqual([
      OnboardingPhase.Welcome,
      OnboardingPhase.SessionDiscovery,
    ]);
    expect(command.snapshot.revision).toBe(0);
    expect(command.snapshot.context.accountStatus).toBe(
      AccountStatus.Established
    );
    expect(command.event).toEqual({
      provider: AccountProvider.GitHub,
      type: OnboardingEvent.AccountEstablished,
    });
  });

  it("hands off the position the guest reached by sign-in, not the one at mount", () => {
    seedDashboardRecord();
    const { rerender } = renderHandoff({ active: false });

    seedResumedAccountRecord();
    rerender({ active: true });

    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    const [command] = mocks.mutate.mock.calls[0];
    expect(command.event.type).toBe(OnboardingEvent.AccountEstablished);
    expect(command.snapshot.state).toMatchObject({
      history: [OnboardingPhase.DashboardAvailable],
      phase: OnboardingPhase.Account,
      resuming: true,
    });
  });

  it("hands off again after a sign-out and a later sign-in on the same mount", () => {
    seedGuestRecord();
    const { rerender } = renderHandoff();
    act(() => {
      settleMutation({ success: true });
    });

    rerender({ active: false });
    seedResumedAccountRecord();
    rerender({ active: true });

    expect(mocks.mutate).toHaveBeenCalledTimes(2);
    const [command] = mocks.mutate.mock.calls[1];
    expect(command.snapshot.state).toMatchObject({
      phase: OnboardingPhase.Account,
      resuming: true,
    });
  });

  it("drops the local record once the server has accepted the run", () => {
    seedGuestRecord();
    const { result, rerender } = renderHandoff();

    act(() => {
      settleMutation({ success: true });
    });
    rerender();

    expect(
      localStorage.getItem(desktopGuestGuidedOnboardingStorageKey)
    ).toBeNull();
    expect(result.current).toBeUndefined();
  });

  it("keeps the local record when the handoff is lost, and stops retrying", () => {
    seedGuestRecord();
    const { rerender } = renderHandoff();

    act(() => {
      settleMutation({ error: lostWrite() });
    });
    rerender();

    expect(
      localStorage.getItem(desktopGuestGuidedOnboardingStorageKey)
    ).not.toBeNull();
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
  });

  it("leaves the guest's position as the run the host reads when the write is lost", () => {
    seedGuestRecord();
    const { result, rerender } = renderHandoff();

    act(() => {
      settleMutation({ error: lostWrite() });
    });
    rerender();

    const held = result.current?.snapshot;
    expect(held?.state.phase).toBe(OnboardingPhase.Account);
    expect(held?.state.history).toEqual([
      OnboardingPhase.Welcome,
      OnboardingPhase.SessionDiscovery,
    ]);
    expect(held?.context.accountStatus).toBe(AccountStatus.Established);
    expect(held?.revision).toBe(0);
    expect(result.current?.isLoading).toBe(false);
  });

  it.each([
    ["a refusal", () => new ApiError("refused", 400)],
    ["a conflict", () => new ApiError("stale revision", 409)],
    ["the machine's own rejection", () => new Error("rejected")],
  ])("hands the mount back to the server on %s", (_label, makeError) => {
    seedGuestRecord();
    const { result, rerender } = renderHandoff();

    act(() => {
      settleMutation({ error: makeError() });
    });
    rerender();

    expect(result.current).toBeUndefined();
  });

  it("holds nothing when the handoff succeeds", () => {
    seedGuestRecord();
    const { result, rerender } = renderHandoff();

    act(() => {
      settleMutation({ success: true });
    });
    rerender();

    expect(result.current).toBeUndefined();
  });

  it("posts the reader's next event against the held position, then releases", () => {
    seedGuestRecord();
    const { result, rerender } = renderHandoff();

    act(() => {
      settleMutation({ error: lostWrite() });
    });
    rerender();

    const held = result.current?.snapshot;
    if (!held) {
      throw new Error("expected a held run");
    }
    act(() => {
      result.current?.postTransition(
        held,
        {
          provider: AccountProvider.GitHub,
          type: OnboardingEvent.AccountEstablished,
        },
        { analytics: { invitesSentCount: 3 } }
      );
    });

    expect(mocks.mutate).toHaveBeenCalledTimes(2);
    const [command] = mocks.mutate.mock.calls[1];
    expect(command.snapshot.revision).toBe(0);
    expect(command.snapshot.state.phase).toBe(OnboardingPhase.Account);
    expect(command.analytics).toEqual({ invitesSentCount: 3 });

    act(() => {
      mocks.mutate.mock.calls[1][1].onSuccess(serverRunAtDashboard());
    });
    rerender();

    expect(result.current).toBeUndefined();
    expect(
      localStorage.getItem(desktopGuestGuidedOnboardingStorageKey)
    ).toBeNull();
    expect(mocks.onDashboardAvailable).toHaveBeenCalledTimes(1);
  });

  it("releases the held position once an event finds the server already owns the run", () => {
    seedGuestRecord();
    const { result, rerender } = renderHandoff();

    act(() => {
      settleMutation({ error: lostWrite() });
    });
    rerender();
    const held = result.current?.snapshot;
    if (!held) {
      throw new Error("expected a held run");
    }

    act(() => {
      result.current?.postTransition(held, {
        provider: AccountProvider.GitHub,
        type: OnboardingEvent.AccountEstablished,
      });
    });
    act(() => {
      settleMutation({ error: new ApiError("stale revision", 409) }, 1);
    });
    rerender();

    expect(result.current).toBeUndefined();
    expect(
      localStorage.getItem(desktopGuestGuidedOnboardingStorageKey)
    ).toBeNull();
  });

  it("keeps the held position when an event is lost in transport too", () => {
    seedGuestRecord();
    const { result, rerender } = renderHandoff();

    act(() => {
      settleMutation({ error: lostWrite() });
    });
    rerender();
    const held = result.current?.snapshot;
    if (!held) {
      throw new Error("expected a held run");
    }

    act(() => {
      result.current?.postTransition(held, {
        provider: AccountProvider.GitHub,
        type: OnboardingEvent.AccountEstablished,
      });
    });
    act(() => {
      settleMutation({ error: lostWrite() }, 1);
    });
    rerender();

    expect(result.current?.snapshot?.state.phase).toBe(OnboardingPhase.Account);
    expect(
      localStorage.getItem(desktopGuestGuidedOnboardingStorageKey)
    ).not.toBeNull();
  });

  it.each([
    ["the organization changes", { organizationId: "org_other" }],
    ["the account changes", { userId: "user_other" }],
  ])("drops the held position when %s underneath it", (_label, switched) => {
    seedGuestRecord();
    const { result, rerender } = renderHandoff();

    act(() => {
      settleMutation({ error: lostWrite() });
    });
    rerender();
    expect(result.current?.snapshot?.state.phase).toBe(OnboardingPhase.Account);

    rerender(switched);

    expect(result.current).toBeUndefined();
  });

  it("posts nothing when the account already owns a server run", () => {
    seedGuestRecord();
    mocks.useGuidedOnboardingSnapshot.mockReturnValue({
      data: {
        ...firstRunServerSnapshot(),
        attemptId: "attempt-1",
        revision: 4,
      },
      isLoading: false,
    });

    const { result, rerender } = renderHandoff();
    rerender();

    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(
      localStorage.getItem(desktopGuestGuidedOnboardingStorageKey)
    ).toBeNull();
    expect(result.current).toBeUndefined();
  });

  it("carries a failed server read on the run, with a Retry, and posts nothing", () => {
    seedGuestRecord();
    const refetch = vi.fn().mockResolvedValue(undefined);
    mocks.useGuidedOnboardingSnapshot.mockReturnValue({
      data: undefined,
      errorUpdatedAt: 1,
      isError: true,
      isFetching: false,
      refetch,
    });

    const { result } = renderHandoff();
    result.current?.readFailure?.onRetry();

    // Still loading on the run: the dialog host decides whether to show the
    // failure, behind `onboarding-sync-improvements`.
    expect(result.current?.isLoading).toBe(true);
    expect(refetch).toHaveBeenCalledOnce();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("holds the mount rather than posting before the server read arrives", () => {
    seedGuestRecord();
    mocks.useGuidedOnboardingSnapshot.mockReturnValue({
      data: undefined,
      isLoading: true,
    });

    const { result } = renderHandoff();

    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(result.current?.isLoading).toBe(true);
  });
});

function renderHandoff(overrides: HandoffOverrides = {}) {
  return renderHook(
    (props: HandoffOverrides = overrides) =>
      useGuestGuidedOnboardingHandoff({
        accountMode: [OnboardingAccountMode.SignedIn],
        active: true,
        analysisStarted: true,
        onDashboardAvailable: mocks.onDashboardAvailable,
        organizationId: ORG_ID,
        syncConsentRecorded: KnownFlag.Yes,
        userId: USER_ID,
        ...props,
      }),
    { initialProps: overrides }
  );
}

type HandoffOverrides = Partial<
  Parameters<typeof useGuestGuidedOnboardingHandoff>[0]
>;

function settleMutation(
  {
    error,
    success,
  }: {
    error?: unknown;
    success?: boolean;
  },
  call = 0
): void {
  const [, callbacks] = mocks.mutate.mock.calls[call];
  if (success) {
    callbacks.onSuccess?.();
  } else {
    callbacks.onError?.(error);
  }
  callbacks.onSettled?.();
}

function lostWrite(): ApiError {
  return new ApiError("Network error", 0);
}

function serverRunAtDashboard(): GuidedOnboardingSnapshot {
  return {
    ...firstRunServerSnapshot(),
    attemptId: "attempt-1",
    revision: 1,
    state: {
      ...serializeOnboardingState(createInitialOnboardingState()),
      history: [OnboardingPhase.DashboardAvailable, OnboardingPhase.InviteTeam],
      organizationEstablished: true,
      phase: OnboardingPhase.DashboardAvailable,
    },
  };
}

describe("account_mode on the handoff (ISS-10913)", () => {
  it("carries the caller's folded auth facts on the handoff command", () => {
    seedGuestRecord();

    renderHandoff({
      accountMode: [
        OnboardingAccountMode.Created,
        OnboardingAccountMode.SignedIn,
      ],
    });

    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    const [command] = mocks.mutate.mock.calls[0];
    expect(command.analytics).toEqual({
      accountMode: [
        OnboardingAccountMode.Created,
        OnboardingAccountMode.SignedIn,
      ],
    });
  });

  it("carries an unknown fold rather than dropping the property", () => {
    seedGuestRecord();

    renderHandoff({ accountMode: [OnboardingAccountMode.Unknown] });

    const [command] = mocks.mutate.mock.calls[0];
    expect(command.analytics).toEqual({
      accountMode: [OnboardingAccountMode.Unknown],
    });
  });
});
