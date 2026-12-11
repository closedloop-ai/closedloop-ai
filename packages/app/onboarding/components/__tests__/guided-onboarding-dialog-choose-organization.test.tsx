// @vitest-environment jsdom

import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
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
} from "@repo/api/src/types/onboarding-phase";
import { settingsLocalSyncPolicyReady } from "@repo/api/src/types/settings-host-capabilities";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AuthAdapterProvider } from "../../../shared/auth/provider";
import { createStaticAuthAdapter } from "../../../shared/auth/static-auth-adapter";
import { FIXTURE_JOINABLE_ORGANIZATION } from "../../lib/guided-onboarding-fixtures";
import {
  CHOOSE_ORGANIZATION_LOOKUP_PENDING_COPY as PENDING_COPY,
  CHOOSE_ORGANIZATION_LOOKUP_UNAVAILABLE_COPY as UNAVAILABLE_LOOKUP_COPY,
} from "../guided-onboarding-choose-organization-step";
import {
  IDLE_INVITE_OUTCOME,
  OnboardingJoinAuthority,
  UNKNOWN_ORGANIZATION_MEMBERS,
} from "../guided-onboarding-data";
import { GuidedOnboardingDialog } from "../guided-onboarding-dialog";
import { GuidedOnboardingDialogHost } from "../guided-onboarding-dialog-host";

const mockHostDeps = vi.hoisted(() => ({
  useGuidedOnboardingSnapshot: vi.fn(),
  useGuidedOnboardingTransition: vi.fn(),
}));

vi.mock("../../../compute/hooks/use-compute-targets", () => ({
  useComputeTargets: () => ({ data: undefined }),
}));

vi.mock("../../hooks/use-guided-onboarding", () => ({
  useGuidedOnboardingSnapshot: mockHostDeps.useGuidedOnboardingSnapshot,
  useGuidedOnboardingTransition: mockHostDeps.useGuidedOnboardingTransition,
}));

vi.mock("../../hooks/use-onboarding-organization-members", () => ({
  useOnboardingOrganizationMembers: () => UNKNOWN_ORGANIZATION_MEMBERS,
}));

vi.mock("../../hooks/use-onboarding-invite-team", () => ({
  useOnboardingInviteTeam: () => ({
    invite: vi.fn(),
    invitedEmails: [],
    outcome: IDLE_INVITE_OUTCOME,
  }),
}));

vi.mock("../../../shared/settings-host/use-local-sync-policy", () => ({
  useLocalSyncPolicy: () => ({
    isWriting: false,
    state: {
      projection: settingsLocalSyncPolicyReady(DataSyncLevel.Full, false),
      status: "settled",
    },
    supported: true,
    write: vi.fn(),
    writeOutcome: null,
  }),
}));

const DOWNLOAD_HREFS = {
  linux: "https://downloads.test/Closedloop.AppImage",
  mac: "https://downloads.test/Closedloop-universal.dmg",
  windows: "https://downloads.test/Closedloop-Setup.exe",
} as const;

describe("GuidedOnboardingDialog — Choose organization", () => {
  it("routes the failed-lookup Retry from the shared host to the re-read", () => {
    const onRetryJoinableOrganizationLookup = vi.fn();
    mockHostDeps.useGuidedOnboardingSnapshot.mockReturnValue({
      data: chooseOrganizationSnapshot(),
      isLoading: false,
    });
    mockHostDeps.useGuidedOnboardingTransition.mockReturnValue({
      isPending: false,
      mutate: vi.fn(),
    });

    render(
      <AuthAdapterProvider
        adapter={createStaticAuthAdapter({
          isLoaded: true,
          orgId: null,
          userId: "user-a",
        })}
      >
        <GuidedOnboardingDialogHost
          analysisStarted
          brand={<span>Closedloop.ai</span>}
          dashboardActive={false}
          desktopMode={false}
          host={OnboardingHost.Web}
          joinableOrganization={{ status: "unavailable" }}
          onBackFallback={vi.fn()}
          onDashboardAvailable={vi.fn()}
          onRetryJoinableOrganizationLookup={onRetryJoinableOrganizationLookup}
          organizationChosen={false}
          organizationName="Example Organization"
          organizationSlug="example-organization"
        />
      </AuthAdapterProvider>
    );

    expect(
      screen.getByRole("alert", { name: UNAVAILABLE_LOOKUP_COPY.title })
    ).toBeInTheDocument();
    expect(screen.queryByText(PENDING_COPY.announcement)).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: UNAVAILABLE_LOOKUP_COPY.retryLabel })
    );

    expect(onRetryJoinableOrganizationLookup).toHaveBeenCalledTimes(1);
  });

  it("routes Create new organization away from the join action", () => {
    const onContinueFromOrganization = vi.fn();
    const onJoinOrganization = vi.fn();
    const onStartCreateOrganization = vi.fn();
    render(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        joinableOrganization={FIXTURE_JOINABLE_ORGANIZATION}
        onComplete={vi.fn()}
        onContinueFromOrganization={onContinueFromOrganization}
        onJoinOrganization={onJoinOrganization}
        onStartCreateOrganization={onStartCreateOrganization}
        open
        phase={OnboardingPhase.ChooseOrganization}
      />
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Create new organization" })
    );
    expect(onStartCreateOrganization).toHaveBeenCalledTimes(1);
    expect(onJoinOrganization).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Join" }));
    expect(onJoinOrganization).toHaveBeenCalledWith(
      FIXTURE_JOINABLE_ORGANIZATION.status === "available"
        ? FIXTURE_JOINABLE_ORGANIZATION.join
        : undefined
    );
    expect(onStartCreateOrganization).toHaveBeenCalledTimes(1);
    expect(onContinueFromOrganization).not.toHaveBeenCalled();
  });

  // ISS-15004 (PRD-856 R10.3): with an organization already active the step
  // names it and, only while one is pending, also offers the invitation.
  it("offers a pending invitation beside the active organization and routes Join to the host", () => {
    const onJoinOrganization = vi.fn();
    const join = {
      authority: OnboardingJoinAuthority.Invitation,
      id: "inv_1",
    };
    render(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        joinableOrganization={{ name: "Self Made", status: "available" }}
        onComplete={vi.fn()}
        onJoinOrganization={onJoinOrganization}
        onRenameOrganization={vi.fn()}
        open
        organizationChosen
        pendingOrganizationInvitation={{ join, name: "Acme Research" }}
        phase={OnboardingPhase.ChooseOrganization}
      />
    );

    expect(screen.getByText("Acme Research")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Join" }));

    expect(onJoinOrganization).toHaveBeenCalledWith(join);
  });

  it("offers no Join beside the active organization when nothing is pending", () => {
    render(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        joinableOrganization={{ name: "Self Made", status: "available" }}
        onComplete={vi.fn()}
        onJoinOrganization={vi.fn()}
        onRenameOrganization={vi.fn()}
        open
        organizationChosen
        phase={OnboardingPhase.ChooseOrganization}
      />
    );

    expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
  });

  // ISS-15004 (PRD-856 R10.3): joining from beside an ACTIVE organization
  // switches the session's organization, so the revision this run holds belongs
  // to the one being left and must not be posted against the new one. Through
  // the real shared host, which owns that post.
  it("joins a pending invitation beside the active organization without posting this run's ready transition", async () => {
    const onJoinOrganization = vi.fn(() => Promise.resolve());
    const mutate = vi.fn();
    mockHostDeps.useGuidedOnboardingSnapshot.mockReturnValue({
      data: chooseOrganizationSnapshot(),
      isLoading: false,
    });
    mockHostDeps.useGuidedOnboardingTransition.mockReturnValue({
      isPending: false,
      mutate,
    });

    render(
      <GuidedOnboardingDialogHost
        analysisStarted
        brand={<span>Closedloop.ai</span>}
        dashboardActive={false}
        desktopMode={false}
        host={OnboardingHost.Web}
        joinableOrganization={{ name: "Self Made", status: "available" }}
        onBackFallback={vi.fn()}
        onDashboardAvailable={vi.fn()}
        onJoinOrganization={onJoinOrganization}
        organizationChosen
        organizationName="Self Made"
        organizationSlug="self-made"
        pendingOrganizationInvitation={{
          join: { authority: OnboardingJoinAuthority.Invitation, id: "inv_1" },
          name: "Acme Research",
        }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Join" }));

    await waitFor(() =>
      expect(onJoinOrganization).toHaveBeenCalledWith({
        authority: OnboardingJoinAuthority.Invitation,
        id: "inv_1",
      })
    );
    expect(mutate).not.toHaveBeenCalled();
    expect(mockHostDeps.useGuidedOnboardingTransition).toHaveBeenCalledWith(
      expect.objectContaining({ pendingOrganizationInvitation: true })
    );
  });

  it("routes the failed-lookup Retry to the host's re-read", () => {
    const onRetryJoinableOrganizationLookup = vi.fn();
    render(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        joinableOrganization={{ status: "unavailable" }}
        onComplete={vi.fn()}
        onRetryJoinableOrganizationLookup={onRetryJoinableOrganizationLookup}
        open
        phase={OnboardingPhase.ChooseOrganization}
      />
    );

    expect(
      screen.getByRole("alert", { name: UNAVAILABLE_LOOKUP_COPY.title })
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: UNAVAILABLE_LOOKUP_COPY.retryLabel })
    );

    expect(onRetryJoinableOrganizationLookup).toHaveBeenCalledTimes(1);
  });

  it("wires the organization step's footer sign-out control", () => {
    const onSignOut = vi.fn();
    render(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        onSignOut={onSignOut}
        open
        phase={OnboardingPhase.ChooseOrganization}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("omits the sign-out control when the host offers no sign-out", () => {
    render(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open
        phase={OnboardingPhase.ChooseOrganization}
      />
    );

    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
  });
});

function chooseOrganizationSnapshot(): GuidedOnboardingSnapshot {
  return {
    attemptId: "attempt-1",
    context: {
      accountProvider: AccountProvider.GitHub,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: true,
      githubConnected: true,
      membership: OrganizationMembership.ExistingMember,
      organizationHasSyncedSessionData: KnownFlag.Yes,
      teamInvited: true,
      tourCompleted: false,
    },
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision: 5,
    state: serializeOnboardingState({
      accountProvider: AccountProvider.GitHub,
      history: [OnboardingPhase.Welcome, OnboardingPhase.Account],
      organizationEstablished: false,
      phase: OnboardingPhase.ChooseOrganization,
      resuming: false,
    }),
  };
}
