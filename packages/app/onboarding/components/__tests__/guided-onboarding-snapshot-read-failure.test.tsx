// @vitest-environment jsdom

/**
 * ISS-14790 (Saffi Hingorani, 2026-12-01): an errored snapshot read with
 * nothing cached keeps a signed-in reader with an active organization on
 * onboarding, in a locked failed-sync state with a Retry.
 */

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
} from "@repo/api/src/types/onboarding-phase";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthAdapterProvider } from "../../../shared/auth/provider";
import { createStaticAuthAdapter } from "../../../shared/auth/static-auth-adapter";
import { FeatureFlagAdapterProvider } from "../../../shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../../shared/feature-flags/static-feature-flag-adapter";
import { ONBOARDING_SYNC_IMPROVEMENTS_FEATURE_FLAG_KEY } from "../../../shared/lib/feature-flags";
import { stateAt } from "../../lib/__tests__/onboarding-transitions-test-helpers";
import { buildOnboardingContext } from "../../lib/guided-onboarding-fixtures";
import type { GuidedOnboardingRun } from "../../lib/guided-onboarding-run";
import {
  IDLE_INVITE_OUTCOME,
  UNKNOWN_ORGANIZATION_MEMBERS,
} from "../guided-onboarding-data";
import { GuidedOnboardingDialogHost } from "../guided-onboarding-dialog-host";

const deps = vi.hoisted(() => ({
  failedSyncFlag: true,
  refetch: vi.fn(),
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
    mutate: vi.fn(),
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

const FAILED_TITLE = "Failed sync";
const RETRY_NAME = "Retry";
const RETRYING_NAME = "Retrying…";
const INSTALL_NAME = /Download .* Desktop App/;
const START_NAME = /Get started/i;

const BANNER_COUNT = /3 \/ 9/;
const BANNER_OVERRIDE = { active: true, analyzed: 3, found: 9, percent: 33 };

const SIGNED_IN = { isLoaded: true, orgId: "org-a", userId: "user-a" };

function downloadSnapshot(): GuidedOnboardingSnapshot {
  return {
    attemptId: "attempt-1",
    context: buildOnboardingContext({
      accountProvider: AccountProvider.Google,
      host: OnboardingHost.Web,
      organizationHasSyncedSessionData: KnownFlag.No,
    }),
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision: 5,
    state: serializeOnboardingState(
      stateAt(OnboardingPhase.DownloadDesktop, {
        accountProvider: AccountProvider.Google,
        organizationEstablished: true,
        history: [
          OnboardingPhase.Welcome,
          OnboardingPhase.Account,
          OnboardingPhase.CreateOrganization,
          OnboardingPhase.InviteTeam,
        ],
      })
    ),
  };
}

type QueryShape = {
  data?: GuidedOnboardingSnapshot;
  errorUpdatedAt?: number;
  isError?: boolean;
  isFetching?: boolean;
  isLoading?: boolean;
};

function useQueryResult(shape: QueryShape) {
  deps.snapshot.mockReturnValue({
    data: undefined,
    errorUpdatedAt: 0,
    isError: false,
    isFetching: false,
    isLoading: false,
    refetch: deps.refetch,
    ...shape,
  });
}

function tree(
  auth:
    | typeof SIGNED_IN
    | { isLoaded: boolean; orgId: string | null; userId: string | null },
  run?: GuidedOnboardingRun,
  organizationInvitationsLoading?: boolean,
  onAnalysisBannerHeightChange?: (height: number) => void
) {
  return (
    <AuthAdapterProvider adapter={createStaticAuthAdapter(auth)}>
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: deps.failedSyncFlag
            ? [ONBOARDING_SYNC_IMPROVEMENTS_FEATURE_FLAG_KEY]
            : [],
        })}
      >
        <GuidedOnboardingDialogHost
          analysisBannerOverride={BANNER_OVERRIDE}
          analysisStarted={false}
          brand={<span>Closedloop.ai</span>}
          dashboardActive={false}
          desktopMode={false}
          host={OnboardingHost.Web}
          onAnalysisBannerHeightChange={onAnalysisBannerHeightChange}
          onBackFallback={vi.fn()}
          onDashboardAvailable={vi.fn()}
          organizationChosen
          organizationInvitationsLoading={organizationInvitationsLoading}
          organizationName="Example"
          organizationSlug="example"
          run={run}
        />
      </FeatureFlagAdapterProvider>
    </AuthAdapterProvider>
  );
}

/** The desktop guest handoff's run once its server read has failed. */
function failedHandoffRun(onRetry: () => void = vi.fn()): GuidedOnboardingRun {
  return {
    isLoading: true,
    postTransition: vi.fn(),
    readFailure: { onRetry, retrying: false },
    snapshot: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  deps.failedSyncFlag = true;
  deps.refetch.mockResolvedValue(undefined);
});

describe("the guided onboarding host when the snapshot read fails (ISS-14790)", () => {
  it("fails closed with the failed-sync state and a Retry when nothing is cached", () => {
    useQueryResult({ isError: true });

    render(tree(SIGNED_IN));

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText(FAILED_TITLE)).toBeTruthy();
    expect(screen.getByRole("button", { name: RETRY_NAME })).toBeTruthy();
    expect(screen.queryByRole("link", { name: INSTALL_NAME })).toBeNull();
  });

  it("refetches on Retry, and shows the normal wizard once the read succeeds", () => {
    useQueryResult({ isError: true });
    const view = render(tree(SIGNED_IN));

    fireEvent.click(screen.getByRole("button", { name: RETRY_NAME }));
    expect(deps.refetch).toHaveBeenCalledOnce();

    useQueryResult({ data: downloadSnapshot() });
    view.rerender(tree(SIGNED_IN));

    expect(screen.queryByText(FAILED_TITLE)).toBeNull();
    expect(screen.getByRole("link", { name: INSTALL_NAME })).toBeTruthy();
  });

  it("shows the retrying label and does not refetch again while a retry is in flight", () => {
    useQueryResult({ isError: true, isFetching: true });

    render(tree(SIGNED_IN));
    fireEvent.click(screen.getByRole("button", { name: RETRYING_NAME }));

    expect(deps.refetch).not.toHaveBeenCalled();
  });

  it("stays on the failed-sync state while a retry of an uncached read is pending", () => {
    // TanStack clears `isError` while a query with no data refetches.
    useQueryResult({ errorUpdatedAt: 1, isFetching: true, isLoading: true });

    render(tree(SIGNED_IN));

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText(FAILED_TITLE)).toBeTruthy();
    expect(screen.getByRole("button", { name: RETRYING_NAME })).toBeTruthy();
  });

  it("shows the failure a supplied run carries", () => {
    useQueryResult({});
    const onRetry = vi.fn();

    render(tree(SIGNED_IN, failedHandoffRun(onRetry)));
    fireEvent.click(screen.getByRole("button", { name: RETRY_NAME }));

    expect(screen.getByText(FAILED_TITLE)).toBeTruthy();
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("does not replace a cached snapshot when a later refetch errors", () => {
    useQueryResult({ data: downloadSnapshot(), isError: true });

    render(tree(SIGNED_IN));

    expect(screen.queryByText(FAILED_TITLE)).toBeNull();
    expect(screen.getByRole("link", { name: INSTALL_NAME })).toBeTruthy();
  });

  it.each([
    ["signed out", { isLoaded: true, orgId: "org-a", userId: null }],
    [
      "without an active organization",
      { isLoaded: true, orgId: null, userId: "user-a" },
    ],
  ])("leaves a reader %s alone", (_name, auth) => {
    useQueryResult({ isError: true });

    render(tree(auth));

    expect(screen.queryByText(FAILED_TITLE)).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("leaves a supplied run to its own source, whatever the server read did", () => {
    useQueryResult({ isError: true });

    render(
      tree(SIGNED_IN, {
        isLoading: false,
        postTransition: vi.fn(),
        snapshot: downloadSnapshot(),
      })
    );

    expect(screen.queryByText(FAILED_TITLE)).toBeNull();
    expect(screen.getByRole("link", { name: INSTALL_NAME })).toBeTruthy();
  });

  it("shows no failure while the read is still loading, nor on a healthy read", () => {
    useQueryResult({ isLoading: true });
    const view = render(tree(SIGNED_IN));
    expect(screen.queryByText(FAILED_TITLE)).toBeNull();

    useQueryResult({ data: downloadSnapshot() });
    view.rerender(tree(SIGNED_IN));
    expect(screen.queryByText(FAILED_TITLE)).toBeNull();
  });
});

describe("the ambient analysis bar under a supplied run whose read failed", () => {
  it("is shown once the dialog shows that failure", () => {
    useQueryResult({});

    render(tree(SIGNED_IN, failedHandoffRun(), false, vi.fn()));

    expect(screen.getByText(BANNER_COUNT)).toBeTruthy();
  });

  it("waits on the run with onboarding-sync-improvements off", () => {
    deps.failedSyncFlag = false;
    useQueryResult({});

    render(tree(SIGNED_IN, failedHandoffRun(), false, vi.fn()));

    expect(screen.queryByText(BANNER_COUNT)).toBeNull();
  });
});

describe("with onboarding-sync-improvements off", () => {
  beforeEach(() => {
    deps.failedSyncFlag = false;
  });

  it.each([
    ["an errored read", { isError: true }],
    [
      "a pending retry",
      { errorUpdatedAt: 1, isFetching: true, isLoading: true },
    ],
  ])("opens no dialog for %s", (_name, shape) => {
    useQueryResult(shape);

    render(tree(SIGNED_IN));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(FAILED_TITLE)).toBeNull();
  });

  it("opens no dialog for the failure a supplied run carries", () => {
    useQueryResult({});

    render(tree(SIGNED_IN, failedHandoffRun()));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(FAILED_TITLE)).toBeNull();
  });
});

describe("the invitation lookup and the steps that may skip Choose", () => {
  function welcomeSnapshot(): GuidedOnboardingSnapshot {
    return {
      ...downloadSnapshot(),
      state: serializeOnboardingState(stateAt(OnboardingPhase.Welcome)),
    };
  }

  it("offers no Start until the lookup has reported", () => {
    useQueryResult({ data: welcomeSnapshot() });

    const view = render(tree(SIGNED_IN, undefined, true));
    expect(screen.queryByRole("button", { name: START_NAME })).toBeNull();

    view.rerender(tree(SIGNED_IN, undefined, false));
    expect(screen.getByRole("button", { name: START_NAME })).toBeTruthy();
  });

  it("does not hold a step past the Choose decision", () => {
    useQueryResult({ data: downloadSnapshot() });

    render(tree(SIGNED_IN, undefined, true));

    expect(screen.getByRole("link", { name: INSTALL_NAME })).toBeTruthy();
  });
});
