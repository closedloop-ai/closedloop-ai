import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  AccountProvider,
  KnownFlag,
  OnboardingHost,
  type OnboardingMachineState,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FeatureFlagAdapterProvider } from "../../../shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../../shared/feature-flags/static-feature-flag-adapter";
import { stateAt } from "../../lib/__tests__/onboarding-transitions-test-helpers";
import { DESKTOP_DOWNLOAD_TITLE } from "../../lib/desktop-download-copy";
import { buildOnboardingContext } from "../../lib/guided-onboarding-fixtures";
import {
  IDLE_INVITE_OUTCOME,
  UNKNOWN_ORGANIZATION_MEMBERS,
} from "../guided-onboarding-data";
import { GuidedOnboardingDialogHost } from "../guided-onboarding-dialog-host";

const deps = vi.hoisted(() => ({
  detectedOs: "mac" as string | null,
  mutate: vi.fn(),
  snapshot: vi.fn(),
}));
vi.mock("../../hooks/use-detected-desktop-os", () => ({
  useDetectedDesktopOs: () => deps.detectedOs,
}));
vi.mock("../../../compute/hooks/use-compute-targets", () => ({
  useComputeTargets: () => ({ data: undefined }),
}));
vi.mock("../../hooks/use-guided-onboarding", () => ({
  useGuidedOnboardingSnapshot: deps.snapshot,
  useGuidedOnboardingTransition: () => ({
    isPending: false,
    mutate: deps.mutate,
  }),
}));
vi.mock("../../hooks/use-onboarding-invite-team", () => ({
  useOnboardingInviteTeam: () => ({
    invite: vi.fn(),
    invitedEmails: [],
    outcome: IDLE_INVITE_OUTCOME,
  }),
}));
vi.mock("../../hooks/use-onboarding-organization-members", () => ({
  useOnboardingOrganizationMembers: () => UNKNOWN_ORGANIZATION_MEMBERS,
}));

beforeEach(() => vi.clearAllMocks());

const BACK = { name: "Back" } as const;

const INITIAL_RUN_HISTORY = [
  OnboardingPhase.Welcome,
  OnboardingPhase.Account,
  OnboardingPhase.CreateOrganization,
  OnboardingPhase.InviteTeam,
];

function downloadState(
  overrides: Partial<OnboardingMachineState>
): OnboardingMachineState {
  return stateAt(OnboardingPhase.DownloadDesktop, {
    accountProvider: AccountProvider.Google,
    organizationEstablished: true,
    ...overrides,
  });
}

function renderHost(state: OnboardingMachineState, host: OnboardingHost) {
  const snapshot: GuidedOnboardingSnapshot = {
    attemptId: "attempt-1",
    context: buildOnboardingContext({
      accountProvider: AccountProvider.Google,
      desktopAppDownloaded: false,
      githubConnected: false,
      host,
      organizationHasSyncedSessionData: KnownFlag.No,
    }),
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision: 5,
    state: serializeOnboardingState(state),
  };
  deps.snapshot.mockReturnValue({ data: snapshot, isLoading: false });
  const onBackFallback = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      <GuidedOnboardingDialogHost
        analysisStarted={false}
        brand={<span>Closedloop.ai</span>}
        dashboardActive={false}
        desktopMode={host === OnboardingHost.Desktop}
        host={host}
        onBackFallback={onBackFallback}
        onDashboardAvailable={vi.fn()}
        onDownloadDesktop={vi.fn()}
        onOpenChange={onOpenChange}
        organizationChosen
        organizationName="Example"
        organizationSlug="example"
      />
    </FeatureFlagAdapterProvider>
  );
  return { onBackFallback, onOpenChange, snapshot };
}

describe("download step Back (ISS-14381)", () => {
  it("returns to the previous wizard step when the run has one", () => {
    const { onBackFallback, onOpenChange, snapshot } = renderHost(
      downloadState({ history: INITIAL_RUN_HISTORY }),
      OnboardingHost.Web
    );

    fireEvent.click(screen.getByRole("button", BACK));

    expect(deps.mutate).toHaveBeenCalledExactlyOnceWith(
      { analytics: undefined, event: { type: OnboardingEvent.Back }, snapshot },
      expect.any(Object)
    );
    expect(onBackFallback).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("renders no Back on a step resumed from the Dashboard, and the modal stays open", () => {
    const { onBackFallback, onOpenChange } = renderHost(
      downloadState({
        history: [OnboardingPhase.DashboardAvailable],
        resuming: true,
      }),
      OnboardingHost.Web
    );

    expect(screen.getByText(DESKTOP_DOWNLOAD_TITLE)).not.toBeNull();
    expect(screen.queryByRole("button", BACK)).toBeNull();
    expect(screen.getByRole("dialog")).not.toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(onBackFallback).not.toHaveBeenCalled();
    expect(deps.mutate).not.toHaveBeenCalled();
  });

  it("never draws the download step on the Desktop host, so it has no exit there", () => {
    const { onBackFallback } = renderHost(
      downloadState({ history: INITIAL_RUN_HISTORY }),
      OnboardingHost.Desktop
    );

    expect(screen.queryByText(DESKTOP_DOWNLOAD_TITLE)).toBeNull();
    expect(onBackFallback).not.toHaveBeenCalled();
  });
});
