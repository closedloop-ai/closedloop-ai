// @vitest-environment jsdom

/**
 * ISS-14953 (PRD-856 A1.1), through the production host: the Web download step
 * offers `Continue` only once the snapshot says the organization has a synced
 * session, for a first user. The installer stays offered either way.
 */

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
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FeatureFlagAdapterProvider } from "../../../shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../../shared/feature-flags/static-feature-flag-adapter";
import { stateAt } from "../../lib/__tests__/onboarding-transitions-test-helpers";
import { buildOnboardingContext } from "../../lib/guided-onboarding-fixtures";
import {
  IDLE_INVITE_OUTCOME,
  UNKNOWN_ORGANIZATION_MEMBERS,
} from "../guided-onboarding-data";
import { GuidedOnboardingDialogHost } from "../guided-onboarding-dialog-host";

const deps = vi.hoisted(() => ({
  mutate: vi.fn(),
  snapshot: vi.fn(),
}));
vi.mock("../../hooks/use-detected-desktop-os", () => ({
  useDetectedDesktopOs: () => "mac",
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

const CONTINUE_NAME = "Continue";
const INSTALL_NAME = /Download .* Desktop App/;

function renderDownload({
  downloadSyncHold = true,
  ...overrides
}: {
  downloadSyncHold?: boolean;
  membership: OrganizationMembership;
  organizationHasSyncedSessionData: KnownFlag;
}) {
  const context = buildOnboardingContext({
    ...(downloadSyncHold ? { downloadSyncHold: true as const } : {}),
    accountProvider: AccountProvider.Google,
    desktopAppDownloaded: true,
    githubConnected: false,
    host: OnboardingHost.Web,
    ...overrides,
  });
  const state = stateAt(OnboardingPhase.DownloadDesktop, {
    accountProvider: AccountProvider.Google,
    organizationEstablished: true,
    history: [
      OnboardingPhase.Welcome,
      OnboardingPhase.Account,
      OnboardingPhase.CreateOrganization,
      OnboardingPhase.InviteTeam,
    ],
  });
  const snapshot: GuidedOnboardingSnapshot = {
    attemptId: "attempt-1",
    context,
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision: 5,
    state: serializeOnboardingState(state),
  };
  deps.snapshot.mockReturnValue({ data: snapshot, isLoading: false });
  const tree = () => (
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      <GuidedOnboardingDialogHost
        analysisStarted={false}
        brand={<span>Closedloop.ai</span>}
        dashboardActive={false}
        desktopMode={false}
        host={OnboardingHost.Web}
        onBackFallback={vi.fn()}
        onDashboardAvailable={vi.fn()}
        organizationChosen
        organizationName="Example"
        organizationSlug="example"
      />
    </FeatureFlagAdapterProvider>
  );
  const view = render(tree());
  return {
    snapshot,
    rerender: (next: GuidedOnboardingSnapshot) => {
      deps.snapshot.mockReturnValue({ data: next, isLoading: false });
      view.rerender(tree());
    },
  };
}

describe("the download step through the host (ISS-14953)", () => {
  it.each([KnownFlag.No, KnownFlag.Unknown])(
    "hides Continue from a first user while the session measure is %s, and keeps the installer",
    (measure) => {
      renderDownload({
        membership: OrganizationMembership.FirstUser,
        organizationHasSyncedSessionData: measure,
      });

      expect(screen.getByRole("link", { name: INSTALL_NAME })).toBeTruthy();
      expect(screen.queryByRole("button", { name: CONTINUE_NAME })).toBeNull();
    }
  );

  it("offers Continue once the snapshot reports a synced session, and Continue posts the download event", () => {
    const { rerender, snapshot } = renderDownload({
      membership: OrganizationMembership.FirstUser,
      organizationHasSyncedSessionData: KnownFlag.No,
    });
    expect(screen.queryByRole("button", { name: CONTINUE_NAME })).toBeNull();

    rerender({
      ...snapshot,
      context: {
        ...snapshot.context,
        organizationHasSyncedSessionData: KnownFlag.Yes,
      },
    });
    fireEvent.click(screen.getByRole("button", { name: CONTINUE_NAME }));

    expect(deps.mutate).toHaveBeenCalledOnce();
    expect(deps.mutate.mock.calls[0]?.[0]).toMatchObject({
      event: { type: OnboardingEvent.DownloadDesktopApp },
    });
  });

  it.each([KnownFlag.No, KnownFlag.Unknown])(
    "hides Continue from an existing member while the session measure is %s",
    (measure) => {
      renderDownload({
        membership: OrganizationMembership.ExistingMember,
        organizationHasSyncedSessionData: measure,
      });

      expect(screen.queryByRole("button", { name: CONTINUE_NAME })).toBeNull();
    }
  );

  it.each([KnownFlag.No, KnownFlag.Unknown])(
    "offers Continue with no downloadSyncHold in the snapshot while the measure is %s",
    (measure) => {
      renderDownload({
        downloadSyncHold: false,
        membership: OrganizationMembership.FirstUser,
        organizationHasSyncedSessionData: measure,
      });

      expect(screen.getByRole("button", { name: CONTINUE_NAME })).toBeTruthy();
    }
  );

  it("keeps Continue for an existing member once a session has synced", () => {
    renderDownload({
      membership: OrganizationMembership.ExistingMember,
      organizationHasSyncedSessionData: KnownFlag.Yes,
    });

    expect(screen.getByRole("button", { name: CONTINUE_NAME })).toBeTruthy();
  });
});
