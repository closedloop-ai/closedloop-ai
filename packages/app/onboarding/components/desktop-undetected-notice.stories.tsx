import type { Meta, StoryObj } from "@storybook/react";
import {
  DesktopRecheckPhase,
  DesktopUndetectedNotice,
} from "./desktop-undetected-notice";

const meta: Meta<typeof DesktopUndetectedNotice> = {
  args: {
    onRecheck: () => {},
    runningVersion: null,
  },
  component: DesktopUndetectedNotice,
  decorators: [
    (Story) => (
      <div className="mx-auto w-full max-w-2xl py-8">
        <Story />
      </div>
    ),
  ],
  tags: ["deprecated", "autodocs"],
  title: "Composites v1.0/Onboarding/Desktop Undetected Notice",
};

export default meta;

type Story = StoryObj<typeof DesktopUndetectedNotice>;

export const Watching: Story = {
  args: {
    detectionExhausted: false,
    latestVersion: null,
    phase: DesktopRecheckPhase.Idle,
  },
};

export const GaveUpWithVersion: Story = {
  args: {
    detectionExhausted: true,
    latestVersion: "1.4.2",
    phase: DesktopRecheckPhase.Idle,
  },
};

export const GaveUpWithoutVersion: Story = {
  args: {
    detectionExhausted: true,
    latestVersion: null,
    phase: DesktopRecheckPhase.Idle,
  },
};

export const Checking: Story = {
  args: {
    detectionExhausted: false,
    latestVersion: "1.4.2",
    phase: DesktopRecheckPhase.Checking,
  },
};

export const StillAbsentAfterRecheck: Story = {
  args: {
    detectionExhausted: true,
    latestVersion: "1.4.2",
    phase: DesktopRecheckPhase.StillAbsent,
  },
};

export const StillAbsentWhileStillWatching: Story = {
  args: {
    detectionExhausted: false,
    latestVersion: null,
    phase: DesktopRecheckPhase.StillAbsent,
  },
};
