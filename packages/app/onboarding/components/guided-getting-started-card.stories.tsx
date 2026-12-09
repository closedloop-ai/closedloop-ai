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
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { guidedOnboardingKeys } from "../hooks/use-guided-onboarding";
import { GETTING_STARTED_STEP_CONTENT } from "./getting-started-card-shell";
import {
  GuidedGettingStartedCard,
  type GuidedGettingStartedCardProps,
} from "./guided-getting-started-card";

const STORY_ORG_ID = "org_test";
const STORY_USER_ID = "user_test";
const SYNC_ACTION_NAME =
  GETTING_STARTED_STEP_CONTENT[PendingOnboardingStep.ChooseSessionSync].label;
const GITHUB_ACTION_NAME =
  GETTING_STARTED_STEP_CONTENT[PendingOnboardingStep.ConnectGitHub].label;
const CREATE_ACCOUNT_ACTION_NAME =
  GETTING_STARTED_STEP_CONTENT[PendingOnboardingStep.CreateAccount].label;
const DOWNLOAD_ACTION_NAME =
  GETTING_STARTED_STEP_CONTENT[PendingOnboardingStep.DownloadDesktop].label;
const INVITE_ACTION_NAME =
  GETTING_STARTED_STEP_CONTENT[PendingOnboardingStep.InviteTeam].label;

const meta: Meta<typeof GuidedGettingStartedCard> = {
  args: {
    analysisStarted: true,
    host: OnboardingHost.Desktop,
    syncConsentReadSettled: true,
    syncConsentRecorded: KnownFlag.No,
  },
  component: GuidedGettingStartedCard,
  decorators: [
    (Story) => (
      <div className="w-64 bg-sidebar p-3">
        <Story />
      </div>
    ),
  ],
  parameters: {
    appCore: {
      queryData: seededCache(OnboardingHost.Desktop),
    },
    layout: "padded",
  },
  tags: ["deprecated", "autodocs"],
  title: "Composites v1.0/Onboarding/Guided Getting Started Card",
};

export default meta;

type Story = StoryObj<typeof GuidedGettingStartedCard>;

export const DesktopSyncConsentPending: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      await canvas.findByRole("button", { name: SYNC_ACTION_NAME })
    ).toBeVisible();
  },
};

export const WebGitHubDeferred: Story = {
  args: {
    analysisStarted: false,
    host: OnboardingHost.Web,
    syncConsentRecorded: KnownFlag.Unknown,
  },
  parameters: {
    appCore: {
      queryData: seededCache(OnboardingHost.Web, { githubConnected: false }),
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      await canvas.findByRole("button", { name: GITHUB_ACTION_NAME })
    ).toBeVisible();
  },
};

export const CreateAccountPending: Story = {
  parameters: {
    appCore: {
      queryData: seededCache(OnboardingHost.Desktop, {
        accountStatus: AccountStatus.Skipped,
      }),
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      await canvas.findByRole("button", { name: CREATE_ACCOUNT_ACTION_NAME })
    ).toBeVisible();
  },
};

export const WebDownloadDesktopPending: Story = {
  args: {
    host: OnboardingHost.Web,
  },
  parameters: {
    appCore: {
      queryData: seededCache(OnboardingHost.Web, {
        desktopAppDownloaded: false,
      }),
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      await canvas.findByRole("button", { name: DOWNLOAD_ACTION_NAME })
    ).toBeVisible();
  },
};

export const InviteTeamPending: Story = {
  parameters: {
    appCore: {
      queryData: seededCache(OnboardingHost.Desktop, {
        teamInvited: false,
      }),
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      await canvas.findByRole("button", { name: INVITE_ACTION_NAME })
    ).toBeVisible();
  },
};

function seededCache(
  host: OnboardingHost,
  context: Partial<GuidedOnboardingSnapshot["context"]> = {}
) {
  return [
    [
      guidedOnboardingKeys.snapshot(host, STORY_ORG_ID, STORY_USER_ID),
      readySnapshot(context),
    ],
  ] as const;
}

function readySnapshot(
  context: Partial<GuidedOnboardingSnapshot["context"]> = {}
): GuidedOnboardingSnapshot {
  return {
    attemptId: "attempt-story",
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
