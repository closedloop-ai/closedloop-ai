import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import { ONBOARDING_SOURCE_RATIO_UNAVAILABLE_FLAG_KEY } from "@repo/api/src/types/onboarding-source-ratio-unavailable-flag";
import { remountKey } from "@repo/design-system/storybook/remount-key";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";
import {
  FIXTURE_ACCOUNT,
  FIXTURE_ANALYSIS_PROGRESS,
  FIXTURE_DOWNLOAD_HREFS,
  FIXTURE_FIRST_MEMBER,
  FIXTURE_GITHUB_CONNECTED,
  FIXTURE_GITHUB_DISCONNECTED,
  FIXTURE_GITHUB_RECONNECT,
  FIXTURE_JOINABLE_ORGANIZATION,
  FIXTURE_ORGANIZATION_MEMBERS,
  FIXTURE_ORGANIZATION_NAME,
  FIXTURE_ORGANIZATION_SLUG,
  FIXTURE_SESSION_DISCOVERY,
  FIXTURE_WITHHELD_RATIO_DISCOVERY,
  measuredAnalysisProgress,
} from "../lib/guided-onboarding-fixtures";
import {
  UNKNOWN_ACCOUNT,
  UNKNOWN_ANALYSIS_PROGRESS,
  UNKNOWN_GITHUB_CONNECTION,
  UNKNOWN_JOINABLE_ORGANIZATION,
  UNKNOWN_ORGANIZATION_MEMBERS,
  UNKNOWN_SESSION_DISCOVERY,
} from "./guided-onboarding-data";
import { GuidedOnboardingDialog } from "./guided-onboarding-dialog";
import type {
  GuidedOnboardingDialogProps,
  WizardPhase,
} from "./guided-onboarding-types";
import {
  DESKTOP_WELCOME_CTA_LABEL,
  WEB_WELCOME_CTA_LABEL,
} from "./guided-onboarding-welcome-copy";

function GuidedOnboardingDialogHost({
  githubSkippable = false,
  initialPhase = OnboardingPhase.Welcome,
  logoUploadDisabled = false,
  logoUploadFails = false,
  newOrganizationLogo,
  open,
  ...props
}: Omit<
  GuidedOnboardingDialogProps,
  | "newOrganizationLogo"
  | "onComplete"
  | "onSkipGitHub"
  | "onUploadOrganizationLogo"
  | "phase"
> & {
  githubSkippable?: boolean;
  initialPhase?: WizardPhase;
  logoUploadDisabled?: boolean;
  logoUploadFails?: boolean;
  newOrganizationLogo?: GuidedOnboardingDialogProps["newOrganizationLogo"];
}) {
  const [phase, setPhase] = useState<WizardPhase>(initialPhase);
  const [history, setHistory] = useState<readonly WizardPhase[]>([]);
  const [finished, setFinished] = useState(false);
  const [confirmedLogo, setConfirmedLogo] =
    useState<GuidedOnboardingDialogProps["newOrganizationLogo"]>(
      newOrganizationLogo
    );

  const goTo = (next: WizardPhase) => {
    setHistory((current) => [...current, phase]);
    setPhase(next);
  };

  const finish = () => setFinished(true);

  return (
    <GuidedOnboardingDialog
      {...props}
      newOrganizationLogo={confirmedLogo}
      onBack={() => {
        const previous = history.at(-1);
        if (!previous) {
          return;
        }
        setHistory((current) => current.slice(0, -1));
        setPhase(previous);
      }}
      onComplete={finish}
      onContinue={() => goTo(OnboardingPhase.Account)}
      onContinueFromDownload={() => goTo(OnboardingPhase.InviteTeam)}
      onContinueFromGitHub={finish}
      onContinueFromInvites={() => goTo(OnboardingPhase.ConnectGitHub)}
      onContinueFromOrganization={() => goTo(OnboardingPhase.SyncPolicy)}
      onContinueFromSync={() => goTo(OnboardingPhase.DownloadDesktop)}
      onCreateOrganization={() => goTo(OnboardingPhase.SyncPolicy)}
      onSkipGitHub={githubSkippable ? finish : undefined}
      onStart={() => goTo(OnboardingPhase.SessionDiscovery)}
      onStartCreateOrganization={() => goTo(OnboardingPhase.CreateOrganization)}
      onUploadOrganizationLogo={
        logoUploadDisabled
          ? undefined
          : async () => {
              await Promise.resolve();
              if (logoUploadFails) {
                throw new Error("Provider refused logo");
              }
              setConfirmedLogo(
                <span
                  aria-label="AcmeCo logo"
                  className="flex size-14 items-center justify-center rounded-lg bg-primary/10 font-semibold text-primary"
                  role="img"
                >
                  A
                </span>
              );
            }
      }
      open={open && !finished}
      phase={phase}
    />
  );
}

const WELCOME_CTA = new RegExp(
  `^(${DESKTOP_WELCOME_CTA_LABEL}|${WEB_WELCOME_CTA_LABEL})$`,
  "i"
);
const SKIP_CTA = /skip for now/i;
const DOWNLOAD_CTA = /Download .* Desktop App/;
const CONTINUE_WITHOUT_INSTALLING_CTA = /continue without installing/i;
const SESSION_DISCOVERY_EYEBROW = "Session discovery";
const CREATE_ORG_CTA = /create new organization/i;
const BACK_CTA = /back/i;
const CHOOSE_ORG_HEADING = /choose an organization/i;

const meta: Meta<typeof GuidedOnboardingDialogHost> = {
  args: {
    account: FIXTURE_ACCOUNT,
    brand: <span className="font-semibold">Closedloop.ai</span>,
    discovery: FIXTURE_SESSION_DISCOVERY,
    downloadHrefs: FIXTURE_DOWNLOAD_HREFS,
    githubConnection: FIXTURE_GITHUB_DISCONNECTED,
    joinableOrganization: FIXTURE_JOINABLE_ORGANIZATION,
    members: FIXTURE_ORGANIZATION_MEMBERS,
    open: true,
    organizationName: FIXTURE_ORGANIZATION_NAME,
    organizationSlug: FIXTURE_ORGANIZATION_SLUG,
  },
  component: GuidedOnboardingDialogHost,
  parameters: { layout: "fullscreen" },
  render: (args) => (
    <GuidedOnboardingDialogHost key={remountKey(args.initialPhase)} {...args} />
  ),
  tags: ["deprecated", "autodocs"],
  title: "Composites v1.0/Onboarding/Guided Onboarding Dialog",
};

export default meta;

type Story = StoryObj<typeof GuidedOnboardingDialogHost>;

export const DesktopWelcome: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await canvas.findByRole("button", {
        name: WELCOME_CTA,
      })
    );
    await expect(
      await canvas.findByText(SESSION_DISCOVERY_EYEBROW)
    ).toBeVisible();
    await expect(canvas.queryByRole("button", { name: WELCOME_CTA })).toBe(
      null
    );
  },
};

export const RestoringSavedProgress: Story = {
  args: {
    restoring: true,
  },
};

export const CompactAccount: Story = {
  args: {
    initialPhase: OnboardingPhase.Account,
  },
  globals: {
    viewport: { value: "mobile1" },
  },
};

export const FirstOrganization: Story = {
  args: {
    initialPhase: OnboardingPhase.CreateOrganization,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body);
    await userEvent.upload(
      await canvas.findByLabelText("Organization logo file"),
      new File(["logo"], "logo.png", { type: "image/png" })
    );
    await expect(await canvas.findByLabelText("AcmeCo logo")).toBeVisible();
  },
};

export const OrganizationLogoUploadFailure: Story = {
  args: {
    initialPhase: OnboardingPhase.CreateOrganization,
    logoUploadFails: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body);
    await userEvent.upload(
      await canvas.findByLabelText("Organization logo file"),
      new File(["logo"], "logo.png", { type: "image/png" })
    );
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "Logo upload failed. Try again."
    );
  },
};

export const ChooseOrganizationToCreateNew: Story = {
  args: {
    initialPhase: OnboardingPhase.ChooseOrganization,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await canvas.findByRole("button", { name: CREATE_ORG_CTA })
    );
    await expect(
      await canvas.findByRole("button", { name: BACK_CTA })
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: BACK_CTA }));
    await expect(
      await canvas.findByRole("heading", { name: CHOOSE_ORG_HEADING })
    ).toBeVisible();
  },
};

export const SyncChoice: Story = {
  args: {
    initialPhase: OnboardingPhase.SyncPolicy,
    syncLevel: DataSyncLevel.Full,
  },
};

export const InviteTeam: Story = {
  args: {
    initialPhase: OnboardingPhase.InviteTeam,
    members: FIXTURE_ORGANIZATION_MEMBERS,
  },
};

export const RequiredGitHubConnection: Story = {
  args: {
    initialPhase: OnboardingPhase.ConnectGitHub,
  },
};

export const GitHubConnectionNeedsRepair: Story = {
  args: {
    githubConnection: FIXTURE_GITHUB_RECONNECT,
    initialPhase: OnboardingPhase.ConnectGitHub,
  },
};

export const GitHubAlreadyConnected: Story = {
  args: {
    githubConnection: FIXTURE_GITHUB_CONNECTED,
    initialPhase: OnboardingPhase.ConnectGitHub,
  },
};

export const GitHubConnectionInFlight: Story = {
  args: {
    githubConnecting: true,
    initialPhase: OnboardingPhase.ConnectGitHub,
  },
};

export const GitHubConnectionWithHostSkip: Story = {
  args: {
    githubSkippable: true,
    initialPhase: OnboardingPhase.ConnectGitHub,
  },
};

export const AnalysisBeforeScanReports: Story = {
  args: {
    discovery: UNKNOWN_SESSION_DISCOVERY,
    initialPhase: OnboardingPhase.SessionDiscovery,
    progress: measuredAnalysisProgress(40),
  },
};

export const AnalysisWithMeasuredScan: Story = {
  args: {
    discovery: FIXTURE_SESSION_DISCOVERY,
    initialPhase: OnboardingPhase.SessionDiscovery,
    progress: FIXTURE_ANALYSIS_PROGRESS,
  },
};

export const AnalysisWithUnknownProgress: Story = {
  args: {
    discovery: FIXTURE_SESSION_DISCOVERY,
    initialPhase: OnboardingPhase.SessionDiscovery,
    progress: UNKNOWN_ANALYSIS_PROGRESS,
  },
};

export const AnalysisWithUnavailableRatio: Story = {
  args: {
    discovery: FIXTURE_WITHHELD_RATIO_DISCOVERY,
    initialPhase: OnboardingPhase.SessionDiscovery,
    progress: measuredAnalysisProgress(99),
  },
  parameters: {
    appCore: { enabledFlags: [ONBOARDING_SOURCE_RATIO_UNAVAILABLE_FLAG_KEY] },
  },
};

export const AnalysisWithUnavailableRatioNarrow: Story = {
  ...AnalysisWithUnavailableRatio,
  globals: {
    viewport: { value: "mobile1" },
  },
};

export const SyncPolicySaving: Story = {
  args: {
    initialPhase: OnboardingPhase.SyncPolicy,
    syncSaving: true,
  },
};

export const SyncPolicySaveFailed: Story = {
  args: {
    initialPhase: OnboardingPhase.SyncPolicy,
    syncError: "We couldn't save your choice. Please try again.",
  },
};

export const InviteWithUnknownMembership: Story = {
  args: {
    initialPhase: OnboardingPhase.InviteTeam,
    members: UNKNOWN_ORGANIZATION_MEMBERS,
  },
};

export const GitHubConnectionBeforeStatusReports: Story = {
  args: {
    githubConnection: UNKNOWN_GITHUB_CONNECTION,
    initialPhase: OnboardingPhase.ConnectGitHub,
  },
};

export const ChooseOrganizationBeforeLookupReports: Story = {
  args: {
    account: UNKNOWN_ACCOUNT,
    initialPhase: OnboardingPhase.ChooseOrganization,
    joinableOrganization: UNKNOWN_JOINABLE_ORGANIZATION,
  },
};

export const ChooseOrganizationWithNoAuthorizedOrganization: Story = {
  args: {
    initialPhase: OnboardingPhase.ChooseOrganization,
    joinableOrganization: { status: "none" },
  },
};

export const ChooseOrganizationWhenTheLookupFailed: Story = {
  args: {
    initialPhase: OnboardingPhase.ChooseOrganization,
    joinableOrganization: { status: "unavailable" },
    onRetryJoinableOrganizationLookup: () => undefined,
  },
};

export const FirstOrganizationWithoutInferredCompany: Story = {
  args: {
    initialPhase: OnboardingPhase.CreateOrganization,
    organizationName: "",
    organizationSlug: "",
  },
};

export const InviteAsFirstMember: Story = {
  args: {
    initialPhase: OnboardingPhase.InviteTeam,
    members: FIXTURE_FIRST_MEMBER,
  },
};

export const InviteSendPending: Story = {
  args: {
    initialPhase: OnboardingPhase.InviteTeam,
    inviteOutcome: { status: "pending" },
    members: FIXTURE_ORGANIZATION_MEMBERS,
  },
};

export const InviteSendPartial: Story = {
  args: {
    initialPhase: OnboardingPhase.InviteTeam,
    inviteOutcome: {
      alreadyMember: 3,
      failed: 0,
      invited: 2,
      status: "partial",
    },
    members: FIXTURE_ORGANIZATION_MEMBERS,
  },
};

export const InviteSendAlreadyMembers: Story = {
  args: {
    initialPhase: OnboardingPhase.InviteTeam,
    inviteOutcome: { alreadyMember: 3, status: "already-member" },
    members: FIXTURE_ORGANIZATION_MEMBERS,
  },
};

export const InviteSendFailed: Story = {
  args: {
    initialPhase: OnboardingPhase.InviteTeam,
    inviteOutcome: {
      failed: 2,
      message: "We couldn't reach the invitation service. Try again.",
      status: "failed",
    },
    members: FIXTURE_ORGANIZATION_MEMBERS,
  },
};

export const DesktopDownloadRequired: Story = {
  args: {
    initialPhase: OnboardingPhase.DownloadDesktop,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body);
    await expect(
      await canvas.findByRole("link", { name: DOWNLOAD_CTA })
    ).toBeVisible();
    await expect(canvas.queryByRole("button", { name: SKIP_CTA })).toBeNull();
    await expect(
      canvas.queryByRole("button", { name: CONTINUE_WITHOUT_INSTALLING_CTA })
    ).toBeNull();
  },
};
