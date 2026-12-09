import { conflictBody } from "@repo/api/src/types/common";
import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import type { GuidedOnboardingTransitionRequest } from "@repo/api/src/types/onboarding-guided";
import { GUIDED_ONBOARDING_STALE_REVISION_ERROR } from "@repo/api/src/types/onboarding-guided";
import { serializeOnboardingState } from "@repo/api/src/types/onboarding-persistence";
import {
  AccountProvider,
  OnboardingHost,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/api-error";
import {
  guidedOnboardingKeys,
  useGuidedOnboardingSnapshot,
  useGuidedOnboardingTransition,
} from "../use-guided-onboarding";
import {
  createGuidedQueryClient,
  createGuidedWrapper,
  EXPERIENCE_VARIANT,
  ORG_A,
  STAMPED_RUN_VARIANT,
  tourSnapshot,
  USER_A,
} from "./guided-onboarding.test-helpers";

const mockApiClient = { get: vi.fn(), post: vi.fn() };

const REJECTED_BACK = /rejected back/;

vi.mock("../../../shared/api/use-api-client", () => ({
  useApiClient: () => mockApiClient,
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useGuidedOnboardingSnapshot", () => {
  it("reads the run for the host it was asked about", async () => {
    const queryClient = createGuidedQueryClient();
    mockApiClient.get.mockResolvedValue(tourSnapshot());

    const { result } = renderHook(
      () => useGuidedOnboardingSnapshot(OnboardingHost.Web),
      { wrapper: createGuidedWrapper(queryClient) }
    );

    await waitFor(() =>
      expect(result.current.data?.state.phase).toBe(
        OnboardingPhase.DashboardTour
      )
    );
    expect(mockApiClient.get).toHaveBeenCalledWith(
      "/onboarding/guided/snapshot?host=web"
    );
    expect(
      queryClient.getQueryData(
        guidedOnboardingKeys.snapshot(OnboardingHost.Web, ORG_A, USER_A)
      )
    ).toBeDefined();
    expect(
      queryClient.getQueryData(
        guidedOnboardingKeys.snapshot(OnboardingHost.Desktop, ORG_A, USER_A)
      )
    ).toBeUndefined();
  });

  it("fails the read rather than handing over a snapshot it cannot parse", async () => {
    const queryClient = createGuidedQueryClient();
    mockApiClient.get.mockResolvedValue(
      tourSnapshot({
        state: { ...tourSnapshot().state, phase: "reticulating_splines" },
      } as never)
    );

    const { result } = renderHook(
      () => useGuidedOnboardingSnapshot(OnboardingHost.Web),
      { wrapper: createGuidedWrapper(queryClient) }
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
  });

  it("does not read anything before the shell's identity hydrates", async () => {
    const queryClient = createGuidedQueryClient();

    const { result } = renderHook(
      () => useGuidedOnboardingSnapshot(OnboardingHost.Web),
      {
        wrapper: createGuidedWrapper(queryClient, {
          isLoaded: false,
          orgId: null,
          userId: null,
        }),
      }
    );

    await waitFor(() => expect(result.current.fetchStatus).toBe("idle"));
    expect(mockApiClient.get).not.toHaveBeenCalled();
  });
});

describe("useGuidedOnboardingTransition", () => {
  function renderTransition(queryClient = createGuidedQueryClient()) {
    const view = renderHook(
      () =>
        useGuidedOnboardingTransition({
          analysisStarted: false,
          experienceVariant: EXPERIENCE_VARIANT,
          host: OnboardingHost.Web,
        }),
      { wrapper: createGuidedWrapper(queryClient) }
    );
    return { queryClient, view };
  }

  it("posts the state its own machine produced, against the revision it read", async () => {
    mockApiClient.post.mockResolvedValue(null);
    const snapshot = tourSnapshot({ experienceVariant: STAMPED_RUN_VARIANT });
    const { view } = renderTransition();

    await act(async () => {
      await view.result.current.mutateAsync({
        event: { type: OnboardingEvent.FinishTour },
        snapshot,
      });
    });

    const [path, command] = mockApiClient.post.mock.calls[0] as [
      string,
      GuidedOnboardingTransitionRequest,
    ];
    expect(path).toBe("/onboarding/guided/transition");
    expect(command.state.phase).toBe(OnboardingPhase.Ready);
    expect(command.state.history).toContain(OnboardingPhase.DashboardTour);
    expect(command.revision).toBe(snapshot.revision);
    expect(command.event).toEqual({ type: OnboardingEvent.FinishTour });
    expect(command.host).toBe(OnboardingHost.Web);
    expect(command.experienceVariant).toBe(STAMPED_RUN_VARIANT);
  });

  it("stamps a run it creates with the variant this host is running", async () => {
    mockApiClient.post.mockResolvedValue(null);
    const { view } = renderTransition();

    await act(async () => {
      await view.result.current.mutateAsync({
        event: { type: OnboardingEvent.FinishTour },
        snapshot: tourSnapshot({ experienceVariant: null }),
      });
    });

    const [, command] = mockApiClient.post.mock.calls[0] as [
      string,
      GuidedOnboardingTransitionRequest,
    ];
    expect(command.experienceVariant).toBe(EXPERIENCE_VARIANT);
  });

  it("never posts an event its machine rejects from this phase", async () => {
    const { view } = renderTransition();

    await act(async () => {
      await expect(
        view.result.current.mutateAsync({
          event: { type: OnboardingEvent.Back },
          snapshot: tourSnapshot(),
        })
      ).rejects.toThrow(REJECTED_BACK);
    });

    expect(mockApiClient.post).not.toHaveBeenCalled();
  });

  it("writes the run the server answered with into the caller's cache", async () => {
    const finished = tourSnapshot({ revision: 8 });
    mockApiClient.post.mockResolvedValue(finished);
    const { queryClient, view } = renderTransition();

    await act(async () => {
      await view.result.current.mutateAsync({
        event: { type: OnboardingEvent.FinishTour },
        snapshot: tourSnapshot(),
      });
    });

    expect(
      queryClient.getQueryData(
        guidedOnboardingKeys.snapshot(OnboardingHost.Web, ORG_A, USER_A)
      )
    ).toEqual(finished);
  });

  it("re-reads rather than caching an answer the server could not compose", async () => {
    mockApiClient.post.mockResolvedValue(null);
    const queryClient = createGuidedQueryClient();
    const key = guidedOnboardingKeys.snapshot(
      OnboardingHost.Web,
      ORG_A,
      USER_A
    );
    queryClient.setQueryData(key, tourSnapshot());
    const { view } = renderTransition(queryClient);

    await act(async () => {
      await view.result.current.mutateAsync({
        event: { type: OnboardingEvent.FinishTour },
        snapshot: tourSnapshot(),
      });
    });

    expect(queryClient.getQueryData(key)).toEqual(tourSnapshot());
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it("re-reads the run after a transition the server refused as stale", async () => {
    const superseded = tourSnapshot();
    mockApiClient.post.mockRejectedValue(
      new ApiError(GUIDED_ONBOARDING_STALE_REVISION_ERROR, 409, {
        data: conflictBody(
          GUIDED_ONBOARDING_STALE_REVISION_ERROR,
          tourSnapshot({ revision: 9 })
        ),
      })
    );
    const queryClient = createGuidedQueryClient();
    const key = guidedOnboardingKeys.snapshot(
      OnboardingHost.Web,
      ORG_A,
      USER_A
    );
    queryClient.setQueryData(key, superseded);
    const { view } = renderTransition(queryClient);

    await act(async () => {
      await expect(
        view.result.current.mutateAsync({
          event: { type: OnboardingEvent.FinishTour },
          snapshot: superseded,
        })
      ).rejects.toThrow(GUIDED_ONBOARDING_STALE_REVISION_ERROR);
    });

    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryData(key)).toEqual(superseded);
  });
});

describe("the organization step a first user's account lands on", () => {
  it.each([
    {
      auth: {},
      expected: OnboardingPhase.InviteTeam,
      identity: "signed in to an organization",
    },
    {
      auth: { isLoaded: false, orgId: null },
      expected: OnboardingPhase.ChooseOrganization,
      identity: "still loading",
    },
    {
      auth: { orgId: null, userId: null },
      expected: OnboardingPhase.ChooseOrganization,
      identity: "signed out",
    },
    {
      auth: { orgId: null },
      expected: OnboardingPhase.CreateOrganization,
      identity: "signed in with no organization",
    },
  ])("posts $expected for a session $identity", async ({ auth, expected }) => {
    mockApiClient.post.mockResolvedValue(null);
    const { result } = renderHook(
      () =>
        useGuidedOnboardingTransition({
          analysisStarted: false,
          experienceVariant: EXPERIENCE_VARIANT,
          host: OnboardingHost.Web,
        }),
      { wrapper: createGuidedWrapper(createGuidedQueryClient(), auth) }
    );

    await act(async () => {
      await result.current.mutateAsync({
        event: {
          provider: AccountProvider.GitHub,
          type: OnboardingEvent.AccountEstablished,
        },
        snapshot: tourSnapshot({
          state: serializeOnboardingState({
            accountProvider: null,
            history: [OnboardingPhase.Welcome],
            organizationEstablished: false,
            phase: OnboardingPhase.Account,
            resuming: false,
          }),
        }),
      });
    });

    const [, command] = mockApiClient.post.mock.calls[0] as [
      string,
      GuidedOnboardingTransitionRequest,
    ];
    expect(command.state.phase).toBe(expected);
  });
});
