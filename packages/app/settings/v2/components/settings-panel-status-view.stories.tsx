import {
  SettingsPanelHost,
  SettingsPanelId,
  SettingsPanelResolutionStatus,
} from "@repo/api/src/types/settings-panel";
import type { Meta, StoryObj } from "@storybook/react";
import { fn } from "storybook/test";
import type { SettingsPanelResolution } from "../lib/settings-panel-resolution";
import { SettingsPanelStatusView } from "./settings-panel-status-view";

const RECOVERY = { href: "/settings?panel=profile", label: "Profile" };

function resolution(
  status: SettingsPanelResolutionStatus,
  overrides: Partial<SettingsPanelResolution> = {}
): SettingsPanelResolution {
  return {
    status,
    requestedPanel: SettingsPanelId.Members,
    requestedPanelId: SettingsPanelId.Members,
    evaluatedPanelId: SettingsPanelId.Members,
    panelId: null,
    fallbackPanelId: SettingsPanelId.Profile,
    ...overrides,
  };
}

const meta = {
  title: "Composites v1.0/Settings/Settings Panel Status View",
  component: SettingsPanelStatusView,
  tags: ["deprecated", "autodocs"],
  args: {
    host: SettingsPanelHost.Web,
    recovery: RECOVERY,
    resolution: resolution(SettingsPanelResolutionStatus.Forbidden),
  },
} satisfies Meta<typeof SettingsPanelStatusView>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Pending: Story = {
  args: { resolution: resolution(SettingsPanelResolutionStatus.Pending) },
};

export const Unknown: Story = {
  args: {
    resolution: resolution(SettingsPanelResolutionStatus.Unknown, {
      requestedPanel: "integrations",
      requestedPanelId: null,
      evaluatedPanelId: null,
    }),
  },
};

export const UnknownWithOverlongValue: Story = {
  args: {
    resolution: resolution(SettingsPanelResolutionStatus.Unknown, {
      requestedPanel:
        "organization-billing-and-invoicing-preferences-legacy-tab-2019",
      requestedPanelId: null,
      evaluatedPanelId: null,
    }),
  },
};

export const Unavailable: Story = {
  args: {
    host: SettingsPanelHost.Web,
    resolution: resolution(SettingsPanelResolutionStatus.Unavailable, {
      requestedPanel: SettingsPanelId.DesktopApp,
      requestedPanelId: SettingsPanelId.DesktopApp,
      evaluatedPanelId: SettingsPanelId.DesktopApp,
    }),
  },
};

export const Forbidden: Story = {};

export const CapabilityError: Story = {
  args: {
    onRetryCapabilities: fn(),
    resolution: resolution(SettingsPanelResolutionStatus.CapabilityError),
  },
};

export const CapabilityErrorWithoutRetry: Story = {
  args: {
    resolution: resolution(SettingsPanelResolutionStatus.CapabilityError),
  },
};

export const ForbiddenWithNoRecovery: Story = {
  args: {
    recovery: null,
    resolution: resolution(SettingsPanelResolutionStatus.Forbidden, {
      fallbackPanelId: null,
    }),
  },
};

export const NarrowColumn: Story = {
  args: {
    resolution: resolution(SettingsPanelResolutionStatus.Unavailable, {
      requestedPanel: SettingsPanelId.DesktopApp,
      requestedPanelId: SettingsPanelId.DesktopApp,
      evaluatedPanelId: SettingsPanelId.DesktopApp,
    }),
  },
  parameters: { viewport: { defaultViewport: "mobile1" } },
};
