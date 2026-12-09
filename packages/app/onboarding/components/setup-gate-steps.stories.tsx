import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  OrganizationMembership,
  PendingOnboardingStep,
} from "@repo/api/src/types/onboarding-phase";
import type { Meta, StoryObj } from "@storybook/react";
import { resolveSetupGate } from "../lib/first-user-setup-gate";
import {
  GettingStartedCardShell,
  GettingStartedStepAction,
} from "./getting-started-card-shell";
import { SetupGateStepList, SyncPolicyGateNotice } from "./setup-gate-steps";

const PROPOSED_COPY = {
  downloaded: "Desktop downloaded. One more step: choose what syncs.",
  explanation:
    "Sessions on your computer can show up in Desktop before they appear here. The web app only shows what you choose to sync. Choose here or in Desktop; either one finishes setup, and Off counts as a choice.",
  listLabel: "Setup steps",
  stepComplete: "Done",
  stepIncomplete: "Not done yet",
} as const;

const meta = {
  title: "Composites/Onboarding/Setup Gate Steps",
  tags: ["experimental"],
  component: SetupGateStepList,
  parameters: { layout: "padded" },
  argTypes: {
    completedOnly: { control: "boolean" },
    copy: { control: false },
    gate: { control: false },
  },
  decorators: [
    (Story) => (
      <div className="w-full max-w-md">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SetupGateStepList>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    copy: PROPOSED_COPY,
    gate: resolveSetupGate({
      desktopAppDownloaded: true,
      membership: OrganizationMembership.FirstUser,
      syncPolicy: null,
    }),
  },
};

export const NotDownloaded: Story = {
  args: {
    copy: PROPOSED_COPY,
    gate: resolveSetupGate({
      desktopAppDownloaded: false,
      membership: OrganizationMembership.FirstUser,
      syncPolicy: null,
    }),
  },
};

export const OffChosen: Story = {
  args: {
    copy: PROPOSED_COPY,
    gate: resolveSetupGate({
      desktopAppDownloaded: true,
      membership: OrganizationMembership.FirstUser,
      syncPolicy: DataSyncLevel.Off,
    }),
  },
};

export const ModalNotice: Story = {
  args: Default.args,
  render: (args) => (
    <SyncPolicyGateNotice copy={PROPOSED_COPY} gate={args.gate} />
  ),
};

export const InGettingStartedCard: Story = {
  args: {
    copy: PROPOSED_COPY,
    gate: resolveSetupGate({
      desktopAppDownloaded: true,
      membership: OrganizationMembership.ExistingMember,
      syncPolicy: null,
    }),
  },
  render: (args) => (
    <div className="w-60">
      <GettingStartedCardShell
        action={
          <>
            <SetupGateStepList
              completedOnly
              copy={args.copy}
              gate={args.gate}
            />
            <GettingStartedStepAction
              step={PendingOnboardingStep.ChooseSessionSync}
            />
          </>
        }
        completed={3}
        total={5}
      />
    </div>
  ),
};
