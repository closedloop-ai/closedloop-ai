// @vitest-environment jsdom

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
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GitHubConnectAction } from "../../../github/lib/github-connect-action";
import { AuthMethods } from "../auth-methods";
import { ConnectGitHubPrompt } from "../connect-github-prompt";
import { GuidedGettingStartedCard } from "../guided-getting-started-card";

function markShape(svg: SVGSVGElement | null) {
  return {
    fill: svg?.getAttribute("fill"),
    paths: svg?.querySelectorAll("path").length,
  };
}

const FILLED = { fill: "currentColor", paths: 1 };

const OUTLINE_IN_MARKUP = /lucide-github/;
const FILLED_IN_MARKUP = /fill="currentColor"/;

function renderSurface(ui: ReactNode) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      {ui}
    </FeatureFlagAdapterProvider>
  );
}

describe("the GitHub mark on the shared onboarding surface", () => {
  it("renders the filled Invertocat mark at the size the surface asks for", () => {
    const { container } = renderSurface(
      <ConnectGitHubPrompt
        action={GitHubConnectAction.Connect}
        onConnect={vi.fn()}
      />
    );

    expect(markShape(container.querySelector("svg.size-6"))).toEqual(FILLED);
  });

  it("renders the filled mark on the desktop sign-in button", () => {
    const { container } = renderSurface(<AuthMethods onSelect={vi.fn()} />);

    expect(markShape(container.querySelector("svg"))).toEqual(FILLED);
  });

  it("server-renders the filled mark without waiting for flag resolution", () => {
    const html = renderToStaticMarkup(
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: [],
        })}
      >
        <ConnectGitHubPrompt
          action={GitHubConnectAction.Connect}
          onConnect={vi.fn()}
        />
      </FeatureFlagAdapterProvider>
    );

    expect(html).not.toMatch(OUTLINE_IN_MARKUP);
    expect(html).toMatch(FILLED_IN_MARKUP);
  });
});

const mockGuidedHooks = vi.hoisted(() => ({
  mutate: vi.fn(),
  useGuidedOnboardingSnapshot: vi.fn(),
  useGuidedOnboardingTransition: vi.fn(),
}));

vi.mock("../../hooks/use-guided-onboarding", () => ({
  useGuidedOnboardingSnapshot: mockGuidedHooks.useGuidedOnboardingSnapshot,
  useGuidedOnboardingTransition: mockGuidedHooks.useGuidedOnboardingTransition,
}));

function pendingGitHubSnapshot(): GuidedOnboardingSnapshot {
  return {
    attemptId: "attempt-1",
    context: {
      accountProvider: AccountProvider.GitHub,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: true,
      githubConnected: false,
      membership: OrganizationMembership.FirstUser,
      organizationHasSyncedSessionData: KnownFlag.Yes,
      teamInvited: true,
      tourCompleted: true,
    },
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision: 3,
    state: serializeOnboardingState({
      accountProvider: AccountProvider.GitHub,
      history: [OnboardingPhase.DashboardAvailable],
      organizationEstablished: true,
      phase: OnboardingPhase.Ready,
      resuming: false,
    }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGuidedHooks.useGuidedOnboardingSnapshot.mockReturnValue({
    data: pendingGitHubSnapshot(),
    isLoading: false,
  });
  mockGuidedHooks.useGuidedOnboardingTransition.mockReturnValue({
    isPending: false,
    mutate: mockGuidedHooks.mutate,
  });
});

describe("the GitHub mark reached through the getting-started step record", () => {
  it("carries the logo into the rendered step icon", () => {
    const navigation = createMemoryNavigation({ initialPath: "/dashboard" });
    const { container } = renderSurface(
      <NavigationProvider adapter={navigation.adapter}>
        <GuidedGettingStartedCard
          analysisStarted={true}
          host={OnboardingHost.Desktop}
        />
      </NavigationProvider>
    );

    const stepIcons = [...container.querySelectorAll("svg")].map(markShape);

    expect(stepIcons).toContainEqual(FILLED);
  });
});
