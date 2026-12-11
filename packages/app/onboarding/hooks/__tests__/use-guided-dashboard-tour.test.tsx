import {
  OnboardingEvent,
  type OnboardingEventInput,
} from "@repo/api/src/types/onboarding-events";
import type { GuidedOnboardingTransitionRequest } from "@repo/api/src/types/onboarding-guided";
import { OnboardingHost } from "@repo/api/src/types/onboarding-phase";
import type { QueryClient } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/api-error";
import { DashboardTourStanding } from "../../lib/dashboard-tour-completion";
import { clearGuidedOnboardingEventRefusals } from "../../lib/guided-onboarding-event-support";
import { useGuidedDashboardTour } from "../use-guided-dashboard-tour";
import {
  createGuidedQueryClient,
  createGuidedWrapper,
  dashboardAvailableSnapshot,
  legacyCompleteSnapshot,
  readySnapshot,
  STAMPED_RUN_VARIANT,
  tourSnapshot,
} from "./guided-onboarding.test-helpers";

const mockApiClient = { get: vi.fn(), post: vi.fn() };

vi.mock("../../../shared/api/use-api-client", () => ({
  useApiClient: () => mockApiClient,
}));

beforeEach(() => {
  vi.clearAllMocks();
  clearGuidedOnboardingEventRefusals();
  mockApiClient.get.mockResolvedValue(tourSnapshot());
  mockApiClient.post.mockResolvedValue(null);
});

function renderTour({
  identity,
  localSeen = false,
  queryClient = createGuidedQueryClient(),
}: {
  identity?: { isLoaded?: boolean; userId?: string | null };
  localSeen?: boolean;
  queryClient?: QueryClient;
} = {}) {
  const withIdentity = createGuidedWrapper(queryClient, identity);
  const wrapper = ({ children }: { children: ReactNode }) =>
    withIdentity({ children });
  return renderHook(
    () =>
      useGuidedDashboardTour({
        analysisStarted: false,
        host: OnboardingHost.Web,
        localSeen,
      }),
    { wrapper }
  );
}

const REFUSED_STATUS = 400;
const CONFLICT_STATUS = 409;

function postedCommand(): GuidedOnboardingTransitionRequest {
  const [, command] = mockApiClient.post.mock.calls[0] as [
    string,
    GuidedOnboardingTransitionRequest,
  ];
  return command;
}

function postedEvents(): OnboardingEventInput[] {
  return mockApiClient.post.mock.calls.map(
    ([, command]) => (command as GuidedOnboardingTransitionRequest).event
  );
}

async function waitForSettledMutations(
  queryClient: QueryClient,
  statuses: readonly string[]
): Promise<void> {
  await waitFor(() =>
    expect(
      queryClient
        .getMutationCache()
        .getAll()
        .map((mutation) => mutation.state.status)
    ).toEqual(statuses)
  );
}

async function callAndSettle(write: () => void): Promise<void> {
  await act(async () => {
    write();
    await Promise.resolve();
  });
}

describe("useGuidedDashboardTour", () => {
  it("owes the tour to a run parked on it", async () => {
    const { result } = renderTour();

    await waitFor(() => expect(result.current.tourRequested).toBe(true));
  });

  it("stops owing the tour once the run records it completed", async () => {
    mockApiClient.get.mockResolvedValue(readySnapshot({ tourCompleted: true }));
    const { result } = renderTour();

    await waitFor(() =>
      expect(result.current.tourStanding).toBe(DashboardTourStanding.Done)
    );
    expect(result.current.tourRequested).toBe(false);
  });

  it("owes nothing to an account whose settled run was never stored", async () => {
    mockApiClient.get.mockResolvedValue(legacyCompleteSnapshot());
    const { result } = renderTour();

    await waitFor(() =>
      expect(result.current.tourStanding).toBe(DashboardTourStanding.Owed)
    );
    expect(result.current.tourRequested).toBe(false);
  });

  it("still owes the tour to a run that deferred it", async () => {
    mockApiClient.get.mockResolvedValue(
      readySnapshot({ tourCompleted: false })
    );
    const { result } = renderTour();

    await waitFor(() => expect(result.current.tourRequested).toBe(true));
    expect(result.current.tourStanding).toBe(DashboardTourStanding.Owed);
  });

  it("still owes the tour to a run parked short of it", async () => {
    mockApiClient.get.mockResolvedValue(dashboardAvailableSnapshot());
    const { result } = renderTour();

    await waitFor(() =>
      expect(result.current.tourStanding).toBe(DashboardTourStanding.Owed)
    );
    expect(result.current.tourRequested).toBe(false);
  });

  it("has no answer at all while the run is still being read", async () => {
    let pendingRead: ((value: unknown) => void) | undefined;
    mockApiClient.get.mockImplementation(
      () =>
        new Promise((resolve) => {
          pendingRead = resolve;
        })
    );
    const { result } = renderTour();

    expect(result.current.tourStanding).toBe(DashboardTourStanding.Unread);

    await act(async () => {
      pendingRead?.(readySnapshot({ tourCompleted: true }));
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(result.current.tourStanding).toBe(DashboardTourStanding.Done)
    );
  });

  it("waits only on a read that was actually issued", async () => {
    let pendingRead: ((value: unknown) => void) | undefined;
    mockApiClient.get.mockImplementation(
      () =>
        new Promise((resolve) => {
          pendingRead = resolve;
        })
    );

    const inFlight = renderTour();
    expect(mockApiClient.get).toHaveBeenCalledTimes(1);
    expect(inFlight.result.current.tourStanding).toBe(
      DashboardTourStanding.Unread
    );

    const signedOut = renderTour({
      identity: { userId: null },
    });

    expect(mockApiClient.get).toHaveBeenCalledTimes(1);
    expect(signedOut.result.current.tourStanding).toBe(
      DashboardTourStanding.Owed
    );

    await act(async () => {
      pendingRead?.(readySnapshot({ tourCompleted: true }));
      await Promise.resolve();
    });
  });

  it("is done on a device that has already seen it, whatever the run says", async () => {
    const { result } = renderTour({
      localSeen: true,
    });

    await waitFor(() => expect(result.current.tourRequested).toBe(true));
    expect(result.current.tourStanding).toBe(DashboardTourStanding.Done);
  });

  it("records the tour as finished", async () => {
    mockApiClient.get.mockResolvedValue(
      tourSnapshot({ experienceVariant: STAMPED_RUN_VARIANT })
    );
    const { result } = renderTour();
    await waitFor(() => expect(result.current.tourRequested).toBe(true));

    await act(async () => {
      result.current.finishTour();
      await vi.waitFor(() => expect(mockApiClient.post).toHaveBeenCalled());
    });

    expect(postedCommand().event).toEqual({
      type: OnboardingEvent.FinishTour,
    });
    expect(postedCommand().experienceVariant).toBe(STAMPED_RUN_VARIANT);
  });

  it("records a completion even on a device that already had it locally", async () => {
    const { result } = renderTour({
      localSeen: true,
    });
    await waitFor(() => expect(result.current.tourRequested).toBe(true));
    expect(result.current.tourStanding).toBe(DashboardTourStanding.Done);

    await act(async () => {
      result.current.finishTour();
      await vi.waitFor(() => expect(mockApiClient.post).toHaveBeenCalled());
    });

    expect(postedCommand().event).toEqual({
      type: OnboardingEvent.FinishTour,
    });
  });

  it("records a run that showed nothing as deferred, never as finished", async () => {
    const { result } = renderTour();
    await waitFor(() => expect(result.current.tourRequested).toBe(true));

    await act(async () => {
      result.current.deferTour();
      await vi.waitFor(() => expect(mockApiClient.post).toHaveBeenCalled());
    });

    expect(postedCommand().event).toEqual({ type: OnboardingEvent.DeferTour });
  });

  it("records a completion against a run that had already deferred its tour", async () => {
    mockApiClient.get.mockResolvedValue(
      readySnapshot({ tourCompleted: false })
    );
    const { result } = renderTour();
    await waitFor(() => expect(result.current.tourRequested).toBe(true));

    await act(async () => {
      result.current.finishTour();
      await vi.waitFor(() => expect(mockApiClient.post).toHaveBeenCalled());
    });

    expect(postedCommand().event).toEqual({
      type: OnboardingEvent.FinishTour,
    });
  });

  it("does not re-defer a run that has already left the tour phase", async () => {
    mockApiClient.get.mockResolvedValue(
      readySnapshot({ tourCompleted: false })
    );
    const queryClient = createGuidedQueryClient();
    const { result } = renderTour({
      queryClient,
    });
    await waitFor(() => expect(result.current.tourRequested).toBe(true));

    await callAndSettle(() => result.current.deferTour());

    expect(mockApiClient.post).not.toHaveBeenCalled();
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
  });

  it("stops re-posting a deferral this API refused outright", async () => {
    mockApiClient.post.mockRejectedValue(
      new ApiError("Invalid request body", REFUSED_STATUS)
    );
    const queryClient = createGuidedQueryClient();
    const { result } = renderTour({
      queryClient,
    });
    await waitFor(() => expect(result.current.tourRequested).toBe(true));

    await callAndSettle(() => result.current.deferTour());
    await waitForSettledMutations(queryClient, ["error"]);

    await callAndSettle(() => result.current.deferTour());

    expect(mockApiClient.post).toHaveBeenCalledTimes(1);
    expect(postedEvents()).toEqual([{ type: OnboardingEvent.DeferTour }]);
  });

  it("retries a deferral the API only failed to carry", async () => {
    mockApiClient.post.mockRejectedValue(
      new ApiError("stale_revision", CONFLICT_STATUS)
    );
    const queryClient = createGuidedQueryClient();
    const { result } = renderTour({
      queryClient,
    });
    await waitFor(() => expect(result.current.tourRequested).toBe(true));

    await callAndSettle(() => result.current.deferTour());
    await waitForSettledMutations(queryClient, ["error"]);

    await callAndSettle(() => result.current.deferTour());

    expect(mockApiClient.post).toHaveBeenCalledTimes(2);
  });

  it("starts no write at all before a run has been read", async () => {
    const queryClient = createGuidedQueryClient();
    let pendingRead: ((value: unknown) => void) | undefined;
    mockApiClient.get.mockImplementation(
      () =>
        new Promise((resolve) => {
          pendingRead = resolve;
        })
    );
    const { result } = renderTour({
      queryClient,
    });

    await callAndSettle(() => result.current.finishTour());

    expect(mockApiClient.post).not.toHaveBeenCalled();
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
    await act(() => {
      pendingRead?.(tourSnapshot());
      return Promise.resolve();
    });
  });
});
