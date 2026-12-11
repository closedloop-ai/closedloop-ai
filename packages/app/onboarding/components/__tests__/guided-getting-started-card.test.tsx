// @vitest-environment jsdom

import { DESKTOP_AUTHORIZE_PATHNAME } from "@repo/api/src/types/desktop-authorize-url";
import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  AccountProvider,
  AccountStatus,
  KnownFlag,
  OnboardingHost,
  OnboardingPhase,
  OrganizationMembership,
  PendingOnboardingStep,
} from "@repo/api/src/types/onboarding-phase";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  GETTING_STARTED_CARD_LABEL,
  GETTING_STARTED_STEP_CONTENT,
} from "../getting-started-card-shell";
import { GuidedGettingStartedCard } from "../guided-getting-started-card";

const mockGuidedHooks = vi.hoisted(() => ({
  mutate: vi.fn(),
  useGuidedOnboardingSnapshot: vi.fn(),
  useGuidedOnboardingTransition: vi.fn(),
}));

vi.mock("../../hooks/use-guided-onboarding", () => ({
  useGuidedOnboardingSnapshot: mockGuidedHooks.useGuidedOnboardingSnapshot,
  useGuidedOnboardingTransition: mockGuidedHooks.useGuidedOnboardingTransition,
}));

const SYNC_ACTION_NAME =
  GETTING_STARTED_STEP_CONTENT[PendingOnboardingStep.ChooseSessionSync].label;
const GITHUB_ACTION_NAME =
  GETTING_STARTED_STEP_CONTENT[PendingOnboardingStep.ConnectGitHub].label;

beforeEach(() => {
  vi.clearAllMocks();
  mockGuidedHooks.useGuidedOnboardingSnapshot.mockReturnValue({
    data: readySnapshot(),
    isLoading: false,
  });
  mockGuidedHooks.useGuidedOnboardingTransition.mockReturnValue({
    isPending: false,
    mutate: mockGuidedHooks.mutate,
  });
});

describe("GuidedGettingStartedCard", () => {
  describe.each([OnboardingHost.Web, OnboardingHost.Desktop])(
    "%s routing",
    (host) => {
      it.each([
        DESKTOP_AUTHORIZE_PATHNAME,
        `/closedloop-ai${DESKTOP_AUTHORIZE_PATHNAME}`,
      ])(
        "suppresses the card on %s and restores it after navigation",
        (pathname) => {
          mockGuidedHooks.useGuidedOnboardingSnapshot.mockReturnValue({
            data: readySnapshot({ githubConnected: false }),
            isLoading: false,
          });
          const navigation = renderCard({ host });
          expect(
            screen.getByLabelText(GETTING_STARTED_CARD_LABEL)
          ).toBeVisible();
          expect(
            screen.getByRole("button", { name: GITHUB_ACTION_NAME })
          ).toBeEnabled();

          act(() => navigation.navigate(pathname));
          expect(
            screen.queryByLabelText(GETTING_STARTED_CARD_LABEL)
          ).toBeNull();

          act(() => navigation.navigate("/dashboard"));
          expect(
            screen.getByLabelText(GETTING_STARTED_CARD_LABEL)
          ).toBeVisible();
          expect(
            screen.getByRole("button", { name: GITHUB_ACTION_NAME })
          ).toBeEnabled();
        }
      );

      it.each([
        DESKTOP_AUTHORIZE_PATHNAME,
        `/closedloop-ai${DESKTOP_AUTHORIZE_PATHNAME}`,
      ])("suppresses the loading skeleton on %s", (pathname) => {
        mockGuidedHooks.useGuidedOnboardingSnapshot.mockReturnValue({
          data: undefined,
          isLoading: true,
        });
        renderCard({ host }, pathname);
        expect(screen.queryByLabelText(GETTING_STARTED_CARD_LABEL)).toBeNull();
      });
    }
  );

  it("renders the Desktop sync choice last as an in-modal action, not a Settings link", () => {
    renderCard({
      host: OnboardingHost.Desktop,
      syncConsentRecorded: KnownFlag.No,
    });

    expect(screen.getByText("3/4")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: SYNC_ACTION_NAME })
    ).toBeEnabled();
    expect(screen.queryByRole("link", { name: SYNC_ACTION_NAME })).toBeNull();
  });

  it("keeps the Desktop denominator at four with no Settings link in play", () => {
    const snapshot = readySnapshot({ githubConnected: false });
    mockGuidedHooks.useGuidedOnboardingSnapshot.mockReturnValue({
      data: snapshot,
      isLoading: false,
    });

    renderCard({
      host: OnboardingHost.Desktop,
      syncConsentRecorded: KnownFlag.No,
    });

    expect(screen.getByText(GITHUB_ACTION_NAME)).toBeInTheDocument();
    expect(screen.getByText("2/4")).toBeInTheDocument();
  });

  it("withholds the sync row until the Desktop consent read is settled", () => {
    renderCard({
      host: OnboardingHost.Desktop,
      syncConsentReadSettled: false,
      syncConsentRecorded: KnownFlag.No,
    });

    expect(screen.queryByLabelText(GETTING_STARTED_CARD_LABEL)).toBeNull();
  });

  it("keeps a settled unknown consent read incomplete and actionable", () => {
    renderCard({
      host: OnboardingHost.Desktop,
      syncConsentReadSettled: true,
      syncConsentRecorded: KnownFlag.Unknown,
    });

    expect(
      screen.getByRole("button", { name: SYNC_ACTION_NAME })
    ).toBeEnabled();
  });

  it("dispatches ResumePendingStep for a phase-backed row", () => {
    const snapshot = readySnapshot({ githubConnected: false });
    mockGuidedHooks.useGuidedOnboardingSnapshot.mockReturnValue({
      data: snapshot,
      isLoading: false,
    });

    renderCard({
      host: OnboardingHost.Desktop,
      syncConsentRecorded: KnownFlag.No,
    });

    expect(screen.getByText(GITHUB_ACTION_NAME)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: GITHUB_ACTION_NAME }));
    expect(mockGuidedHooks.mutate).toHaveBeenCalledWith({
      event: {
        step: PendingOnboardingStep.ConnectGitHub,
        type: OnboardingEvent.ResumePendingStep,
      },
      snapshot,
    });
  });
});

function renderCard(
  props: Partial<ComponentProps<typeof GuidedGettingStartedCard>>,
  initialPath = "/dashboard"
) {
  const navigation = createMemoryNavigation({ initialPath });

  render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      <NavigationProvider adapter={navigation.adapter}>
        <GuidedGettingStartedCard
          analysisStarted={true}
          host={OnboardingHost.Desktop}
          {...props}
        />
      </NavigationProvider>
    </FeatureFlagAdapterProvider>
  );
  return navigation;
}

function readySnapshot(
  context: Partial<GuidedOnboardingSnapshot["context"]> = {}
): GuidedOnboardingSnapshot {
  return {
    attemptId: "attempt-1",
    context: {
      accountProvider: AccountProvider.GitHub,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: true,
      githubConnected: true,
      membership: OrganizationMembership.FirstUser,
      organizationHasSyncedSessionData: KnownFlag.Yes,
      teamInvited: true,
      tourCompleted: true,
      ...context,
    },
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision: 3,
    state: serializeOnboardingState({
      accountProvider: AccountProvider.GitHub,
      history: [
        OnboardingPhase.DashboardAvailable,
        OnboardingPhase.DashboardTour,
      ],
      organizationEstablished: true,
      phase: OnboardingPhase.Ready,
      resuming: false,
    }),
  };
}
