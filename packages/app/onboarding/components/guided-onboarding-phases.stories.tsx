import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import {
  Dialog,
  DialogContent,
} from "@repo/design-system/components/ui/dialog";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, fn, within } from "storybook/test";
import {
  FIXTURE_ACCOUNT,
  FIXTURE_DOWNLOAD_HREFS,
  FIXTURE_GITHUB_DISCONNECTED,
  FIXTURE_JOINABLE_ORGANIZATION,
  FIXTURE_ORGANIZATION_MEMBERS,
  FIXTURE_ORGANIZATION_NAME,
  FIXTURE_ORGANIZATION_SLUG,
  FIXTURE_SESSION_DISCOVERY,
  measuredAnalysisProgress,
} from "../lib/guided-onboarding-fixtures";
import { GUIDED_ONBOARDING_PHASES } from "./guided-onboarding-phase-registry";
import type {
  GuidedOnboardingPhaseSource,
  WizardPhase,
} from "./guided-onboarding-types";

function GuidedOnboardingPhaseHost({
  phase,
  syncLevel,
  ...rest
}: Omit<GuidedOnboardingPhaseSource, "onSyncLevelChange"> & {
  phase: WizardPhase;
}) {
  const [selectedSyncLevel, setSelectedSyncLevel] = useState(syncLevel);
  const source: GuidedOnboardingPhaseSource = {
    ...rest,
    onSyncLevelChange: setSelectedSyncLevel,
    syncLevel: selectedSyncLevel,
  };

  return (
    <Dialog open>
      <DialogContent
        className="grid-cols-1 gap-0 overflow-hidden p-0 transition-none focus:outline-hidden"
        showCloseButton={false}
        size="large"
      >
        {GUIDED_ONBOARDING_PHASES[phase].render(source)}
      </DialogContent>
    </Dialog>
  );
}

const meta: Meta<typeof GuidedOnboardingPhaseHost> = {
  args: {
    account: FIXTURE_ACCOUNT,
    accountCreated: false,
    accountMethod: null,
    allowSkipAccount: true,
    analysisStarted: true,
    allowStagedOrganizationLogo: true,
    annotations: {},
    brand: <span className="font-semibold">Closedloop.ai</span>,
    desktopAppDownloaded: false,
    desktopMode: true,
    discovery: FIXTURE_SESSION_DISCOVERY,
    downloadHrefs: FIXTURE_DOWNLOAD_HREFS,
    githubConnecting: false,
    githubConnection: FIXTURE_GITHUB_DISCONNECTED,
    invitedEmails: [],
    joinableOrganization: FIXTURE_JOINABLE_ORGANIZATION,
    members: FIXTURE_ORGANIZATION_MEMBERS,
    onComplete: fn(),
    onCreateOrganization: fn(),
    organizationChosen: false,
    organizationName: FIXTURE_ORGANIZATION_NAME,
    organizationSlug: FIXTURE_ORGANIZATION_SLUG,
    privacyHref: "/legal/privacy",
    progress: measuredAnalysisProgress(0),
    syncLevel: DataSyncLevel.Full,
    termsHref: "/legal/terms",
  },
  component: GuidedOnboardingPhaseHost,
  parameters: { layout: "fullscreen" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body);
    await expect(await canvas.findByRole("dialog")).toHaveAccessibleName();
  },
  tags: ["deprecated", "autodocs"],
  title: "Composites v1.0/Onboarding/Guided Onboarding Phases",
};

export default meta;

type Story = StoryObj<typeof GuidedOnboardingPhaseHost>;

export const Welcome: Story = {
  args: { phase: OnboardingPhase.Welcome },
};

export const SessionDiscovery: Story = {
  args: { phase: OnboardingPhase.SessionDiscovery },
};

export const Account: Story = {
  args: { phase: OnboardingPhase.Account },
};

export const CreateOrganization: Story = {
  args: { phase: OnboardingPhase.CreateOrganization },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body);
    await expect(await canvas.findByRole("dialog")).toHaveAccessibleName();
    await expect(
      await canvas.findByRole("button", { name: "Upload organization logo" })
    ).toBeEnabled();
  },
};

export const ChooseOrganization: Story = {
  args: { phase: OnboardingPhase.ChooseOrganization },
};

export const SyncPolicy: Story = {
  args: { phase: OnboardingPhase.SyncPolicy },
};

export const DownloadDesktop: Story = {
  args: { phase: OnboardingPhase.DownloadDesktop },
};

export const InviteTeam: Story = {
  args: { phase: OnboardingPhase.InviteTeam },
};

export const ConnectGitHub: Story = {
  args: { phase: OnboardingPhase.ConnectGitHub },
};
