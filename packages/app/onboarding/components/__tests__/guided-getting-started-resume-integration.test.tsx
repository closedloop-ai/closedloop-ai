// @vitest-environment jsdom

import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  restoreOnboardingState,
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
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthAdapterProvider } from "../../../shared/auth/provider";
import { createStaticAuthAdapter } from "../../../shared/auth/static-auth-adapter";
import { createGuidedQueryClient } from "../../hooks/__tests__/guided-onboarding.test-helpers";
import type { GuidedOnboardingRun } from "../../lib/guided-onboarding-run";
import { transitionOnboarding } from "../../lib/onboarding-transitions";
import { GETTING_STARTED_STEP_CONTENT } from "../getting-started-card-shell";
import { GuidedGettingStartedCard } from "../guided-getting-started-card";
import { GuidedOnboardingDialogHost } from "../guided-onboarding-dialog-host";

const mockApiClient = { get: vi.fn(), post: vi.fn() };

vi.mock("../../../shared/api/use-api-client", () => ({
  useApiClient: () => mockApiClient,
}));

const INVITE_ACTION_NAME =
  GETTING_STARTED_STEP_CONTENT[PendingOnboardingStep.InviteTeam].label;
const SYNC_ACTION_NAME =
  GETTING_STARTED_STEP_CONTENT[PendingOnboardingStep.ChooseSessionSync].label;
const INVITE_STEP_TITLE = "Invite people you build with";
const SYNC_STEP_TITLE = "Choose what to sync";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("resuming a checklist step from the sidebar card", () => {
  it("opens the invite step from the 2/4 state where both invite and sync are outstanding", async () => {
    mountShell({ syncConsentRecorded: KnownFlag.No, teamInvited: false });

    await waitFor(() => expect(screen.getByText("2/4")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: INVITE_ACTION_NAME }));

    await waitFor(() =>
      expect(screen.getByText(INVITE_STEP_TITLE)).toBeInTheDocument()
    );
  });

  it("opens the invite step from the 3/4 state where only invite is outstanding", async () => {
    mountShell({ syncConsentRecorded: KnownFlag.Yes, teamInvited: false });

    await waitFor(() => expect(screen.getByText("3/4")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: INVITE_ACTION_NAME }));

    await waitFor(() =>
      expect(screen.getByText(INVITE_STEP_TITLE)).toBeInTheDocument()
    );
  });

  it("opens the invite step when a run override owns the mount", async () => {
    mountShell({
      syncConsentRecorded: KnownFlag.No,
      teamInvited: false,
      useRunOverride: true,
    });

    await waitFor(() => expect(screen.getByText("2/4")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: INVITE_ACTION_NAME }));

    await waitFor(() =>
      expect(screen.getByText(INVITE_STEP_TITLE)).toBeInTheDocument()
    );
  });

  it("posts one resume for a double press while the run's post is in flight", async () => {
    const posted: string[] = [];
    mountShell({
      pendingPost: posted,
      syncConsentRecorded: KnownFlag.No,
      teamInvited: false,
      useRunOverride: true,
    });

    await waitFor(() => expect(screen.getByText("2/4")).toBeInTheDocument());
    const action = screen.getByRole("button", { name: INVITE_ACTION_NAME });
    fireEvent.click(action);
    await waitFor(() => expect(posted).toHaveLength(1));

    fireEvent.click(action);
    expect(action).toBeDisabled();
    expect(posted).toHaveLength(1);
  });

  it("opens the sync step in the modal rather than sending the reader to Settings", async () => {
    mountShell({ syncConsentRecorded: KnownFlag.No, teamInvited: true });

    await waitFor(() => expect(screen.getByText("3/4")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: SYNC_ACTION_NAME }));

    await waitFor(() =>
      expect(screen.getByText(SYNC_STEP_TITLE)).toBeInTheDocument()
    );
  });
});

function mountShell({
  pendingPost,
  syncConsentRecorded,
  teamInvited,
  useRunOverride = false,
}: {
  pendingPost?: string[];
  syncConsentRecorded: KnownFlag;
  teamInvited: boolean;
  useRunOverride?: boolean;
}) {
  const snapshot = readySnapshot({ teamInvited });
  mockApiClient.get.mockResolvedValue(snapshot);
  mockApiClient.post.mockImplementation(
    (_path: string, command: { state: unknown }) => ({
      ...snapshot,
      revision: snapshot.revision + 1,
      state: command.state,
    })
  );
  const navigation = createMemoryNavigation({ initialPath: "/dashboard" });

  render(
    <QueryClientProvider client={createGuidedQueryClient()}>
      <AuthAdapterProvider
        adapter={createStaticAuthAdapter({
          isLoaded: true,
          orgId: "org-a",
          userId: "user-a",
        })}
      >
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
        >
          <NavigationProvider adapter={navigation.adapter}>
            <Shell
              initialSnapshot={snapshot}
              pendingPost={pendingPost}
              syncConsentRecorded={syncConsentRecorded}
              useRunOverride={useRunOverride}
            />
          </NavigationProvider>
        </FeatureFlagAdapterProvider>
      </AuthAdapterProvider>
    </QueryClientProvider>
  );
}

function Shell({
  initialSnapshot,
  pendingPost,
  syncConsentRecorded,
  useRunOverride,
}: {
  initialSnapshot: GuidedOnboardingSnapshot;
  pendingPost?: string[];
  syncConsentRecorded: KnownFlag;
  useRunOverride: boolean;
}) {
  const localRun = useLocalRun(initialSnapshot, syncConsentRecorded);
  const pendingRun: GuidedOnboardingRun = {
    isLoading: false,
    postTransition: (_current, event) => {
      pendingPost?.push(event.type);
    },
    snapshot: initialSnapshot,
  };
  const run = resolveRun({ localRun, pendingPost, pendingRun, useRunOverride });

  return (
    <>
      <GuidedOnboardingDialogHost
        analysisStarted={true}
        brand={null}
        dashboardActive={true}
        desktopMode={true}
        githubStatus={null}
        host={OnboardingHost.Desktop}
        onBackFallback={() => undefined}
        onDashboardAvailable={() => undefined}
        organizationChosen={true}
        run={run}
        syncConsentRecorded={syncConsentRecorded}
      />
      <GuidedGettingStartedCard
        analysisStarted={true}
        host={OnboardingHost.Desktop}
        run={run}
        syncConsentRecorded={syncConsentRecorded}
      />
    </>
  );
}

function useLocalRun(
  initialSnapshot: GuidedOnboardingSnapshot,
  syncConsentRecorded: KnownFlag
): GuidedOnboardingRun {
  const [snapshot, setSnapshot] =
    useState<GuidedOnboardingSnapshot>(initialSnapshot);

  return {
    isLoading: false,
    postTransition: (current, event) => {
      const result = transitionOnboarding(
        restoreOnboardingState(current.state, OnboardingHost.Desktop).state,
        event,
        {
          ...current.context,
          analysisStarted: true,
          host: OnboardingHost.Desktop,
          organizationActive: KnownFlag.Yes,
          syncConsentRecorded,
        }
      );
      if (result.status !== "moved") {
        return;
      }
      setSnapshot({
        ...current,
        revision: current.revision + 1,
        state: serializeOnboardingState(result.state),
      });
    },
    snapshot,
  };
}

function readySnapshot({
  teamInvited,
}: {
  teamInvited: boolean;
}): GuidedOnboardingSnapshot {
  return {
    attemptId: "attempt-1",
    context: {
      accountProvider: AccountProvider.GitHub,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: true,
      githubConnected: true,
      membership: OrganizationMembership.FirstUser,
      organizationHasSyncedSessionData: KnownFlag.Yes,
      teamInvited,
      tourCompleted: true,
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

function resolveRun({
  localRun,
  pendingPost,
  pendingRun,
  useRunOverride,
}: {
  localRun: GuidedOnboardingRun;
  pendingPost?: string[];
  pendingRun: GuidedOnboardingRun;
  useRunOverride: boolean;
}): GuidedOnboardingRun | undefined {
  if (!useRunOverride) {
    return;
  }
  return pendingPost ? pendingRun : localRun;
}
