import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import { GuidedOnboardingDialog } from "@repo/app/onboarding/components/guided-onboarding-dialog";
import type {
  GuidedOnboardingDialogProps,
  WizardPhase,
} from "@repo/app/onboarding/components/guided-onboarding-types";
import {
  FIXTURE_ACCOUNT,
  FIXTURE_ANALYSIS_PROGRESS,
  FIXTURE_DOWNLOAD_HREFS,
  FIXTURE_GITHUB_DISCONNECTED,
  FIXTURE_JOINABLE_ORGANIZATION,
  FIXTURE_ORGANIZATION_MEMBERS,
  FIXTURE_ORGANIZATION_NAME,
  FIXTURE_ORGANIZATION_SLUG,
  FIXTURE_SESSION_DISCOVERY,
} from "@repo/app/onboarding/lib/guided-onboarding-fixtures";
import { remountKey } from "@repo/design-system/storybook/remount-key";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

type OnboardingSurfaceMode =
  | "guided-welcome"
  | "guided-connect-github"
  | "guided-session-discovery"
  | "guided-sync-policy"
  | "guided-invite-team";

type OnboardingSurfaceProps = {
  mode?: OnboardingSurfaceMode;
};

const GUIDED_ONBOARDING_BRAND = (
  <span className="font-semibold">Closedloop.ai</span>
);

const GUIDED_ONBOARDING_MODE_CONFIG: Record<
  OnboardingSurfaceMode,
  {
    initialPhase: WizardPhase;
    progress?: GuidedOnboardingDialogProps["progress"];
    syncLevel?: GuidedOnboardingDialogProps["syncLevel"];
  }
> = {
  "guided-connect-github": { initialPhase: OnboardingPhase.ConnectGitHub },
  "guided-invite-team": { initialPhase: OnboardingPhase.InviteTeam },
  "guided-session-discovery": {
    initialPhase: OnboardingPhase.SessionDiscovery,
    progress: FIXTURE_ANALYSIS_PROGRESS,
  },
  "guided-sync-policy": {
    initialPhase: OnboardingPhase.SyncPolicy,
    syncLevel: DataSyncLevel.Full,
  },
  "guided-welcome": { initialPhase: OnboardingPhase.Welcome },
};

function GuidedOnboardingDialogHost({
  initialPhase,
  progress,
  syncLevel,
}: {
  initialPhase: WizardPhase;
  progress?: GuidedOnboardingDialogProps["progress"];
  syncLevel?: GuidedOnboardingDialogProps["syncLevel"];
}) {
  const [phase, setPhase] = useState<WizardPhase>(initialPhase);
  const [history, setHistory] = useState<readonly WizardPhase[]>([]);
  const [finished, setFinished] = useState(false);

  const goTo = (next: WizardPhase) => {
    setHistory((current) => [...current, phase]);
    setPhase(next);
  };

  const finish = () => setFinished(true);

  return (
    <GuidedOnboardingDialog
      account={FIXTURE_ACCOUNT}
      brand={GUIDED_ONBOARDING_BRAND}
      discovery={FIXTURE_SESSION_DISCOVERY}
      downloadHrefs={FIXTURE_DOWNLOAD_HREFS}
      githubConnection={FIXTURE_GITHUB_DISCONNECTED}
      joinableOrganization={FIXTURE_JOINABLE_ORGANIZATION}
      members={FIXTURE_ORGANIZATION_MEMBERS}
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
      onStart={() => goTo(OnboardingPhase.Account)}
      onStartCreateOrganization={() => goTo(OnboardingPhase.CreateOrganization)}
      open={!finished}
      organizationName={FIXTURE_ORGANIZATION_NAME}
      organizationSlug={FIXTURE_ORGANIZATION_SLUG}
      phase={phase}
      progress={progress}
      syncLevel={syncLevel}
    />
  );
}

function OnboardingSurface({
  mode = "guided-welcome",
}: OnboardingSurfaceProps) {
  const config = GUIDED_ONBOARDING_MODE_CONFIG[mode];
  return (
    <GuidedOnboardingDialogHost
      initialPhase={config.initialPhase}
      key={remountKey(mode)}
      progress={config.progress}
      syncLevel={config.syncLevel}
    />
  );
}

const meta = {
  title: "Surfaces v1.0/Onboarding",
  component: OnboardingSurface,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    mode: {
      options: [
        "guided-welcome",
        "guided-connect-github",
        "guided-session-discovery",
        "guided-sync-policy",
        "guided-invite-team",
      ],
      control: { type: "radio" },
      description:
        "guided-*: the real GuidedOnboardingDialog, opened directly on the named phase.",
      table: { category: "Composition" },
    },
  },
  args: {
    mode: "guided-welcome",
  },
  parameters: {
    layout: "fullscreen",
    docs: { story: { inline: false, iframeHeight: 900 } },
  },
} satisfies Meta<typeof OnboardingSurface>;

export default meta;

type Story = StoryObj<typeof meta>;

export const GuidedOnboardingWelcome: Story = {
  name: "Guided onboarding: welcome",
  args: { mode: "guided-welcome" },
};

export const GuidedOnboardingConnectGitHub: Story = {
  name: "Guided onboarding: connect GitHub",
  args: { mode: "guided-connect-github" },
};

export const GuidedOnboardingSessionScan: Story = {
  name: "Guided onboarding: session scan",
  args: { mode: "guided-session-discovery" },
};

export const GuidedOnboardingSyncChoice: Story = {
  name: "Guided onboarding: sync choice",
  args: { mode: "guided-sync-policy" },
};

export const GuidedOnboardingInviteTeam: Story = {
  name: "Guided onboarding: invite team",
  args: { mode: "guided-invite-team" },
};
