import type { Meta, StoryObj } from "@storybook/react";
import { fn } from "storybook/test";
import {
  ORG_POLICY_SAVE_OUTCOME_ALERTS,
  OrgPolicyFieldState,
  OrgPolicySaveOutcome,
} from "../lib/org-policy-toggle-state";
import {
  OrgPolicyEditableCard,
  OrgPolicyErrorState,
  OrgPolicyLoadingState,
  OrgPolicyUnavailableState,
} from "./org-policy-toggle-card";

const TITLE = "Session transcript sync";

const DESCRIPTION =
  "Control whether desktop sessions sync their transcripts to the cloud.";

const TOGGLE_LABEL = "Sync session transcripts";

const TOGGLE_HELP_TEXT =
  "When on, transcripts captured on the desktop are stored in the cloud so they can be searched and reviewed.";

const idleSaveState = {
  requested: undefined,
  isSaving: false,
  saveAlert: null,
};

const meta = {
  title: "Composites v1.0/Settings/Org Policy Toggle Card",
  component: OrgPolicyEditableCard,
  tags: ["deprecated", "autodocs"],
  args: {
    description: DESCRIPTION,
    saveState: idleSaveState,
    state: OrgPolicyFieldState.Enabled,
    title: TITLE,
    toggleHelpText: TOGGLE_HELP_TEXT,
    toggleId: "session-sync-policy-enabled",
    toggleLabel: TOGGLE_LABEL,
    onToggle: fn(),
  },
} satisfies Meta<typeof OrgPolicyEditableCard>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Enabled: Story = {};

export const Disabled: Story = {
  args: {
    state: OrgPolicyFieldState.Disabled,
  },
};

export const Saving: Story = {
  args: {
    saveState: {
      requested: true,
      isSaving: true,
      saveAlert: null,
    },
    state: OrgPolicyFieldState.Disabled,
  },
};

export const SaveError: Story = {
  args: {
    saveState: {
      requested: true,
      isSaving: false,
      saveAlert:
        ORG_POLICY_SAVE_OUTCOME_ALERTS[OrgPolicySaveOutcome.RequestFailed],
    },
    state: OrgPolicyFieldState.Disabled,
  },
};

export const NotConfirmed: Story = {
  args: {
    saveState: {
      requested: true,
      isSaving: false,
      saveAlert:
        ORG_POLICY_SAVE_OUTCOME_ALERTS[OrgPolicySaveOutcome.NotConfirmed],
    },
    state: OrgPolicyFieldState.Disabled,
  },
};

export const Loading: Story = {
  args: {
    title: TITLE,
  },
  parameters: {
    controls: { include: ["title"] },
  },
  render: (args) => <OrgPolicyLoadingState title={args.title} />,
};

export const LoadError: Story = {
  parameters: {
    controls: { include: ["description", "title", "toggleHelpText"] },
  },
  render: (args) => (
    <OrgPolicyErrorState
      description={args.description}
      message="Request failed with status 500"
      title={args.title}
      toggleHelpText={args.toggleHelpText}
    />
  ),
};

export const Unavailable: Story = {
  parameters: {
    controls: { include: ["description", "title", "toggleHelpText"] },
  },
  render: (args) => (
    <OrgPolicyUnavailableState
      description={args.description}
      title={args.title}
      toggleHelpText={args.toggleHelpText}
    />
  ),
};

export const UnavailableAfterUnconfirmedSave: Story = {
  parameters: {
    controls: { include: ["description", "title", "toggleHelpText"] },
  },
  render: (args) => (
    <OrgPolicyUnavailableState
      description={args.description}
      saveAlert={
        ORG_POLICY_SAVE_OUTCOME_ALERTS[OrgPolicySaveOutcome.NotConfirmed]
      }
      title={args.title}
      toggleHelpText={args.toggleHelpText}
    />
  ),
};
