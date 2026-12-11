import {
  InboxV2Design,
  type InboxV2DesignProps,
} from "@repo/app/inbox/components/inbox-v2-design/inbox-v2-design";
import {
  InboxDesignView,
  InboxFeedLayout,
  InboxGrouping,
  InboxPriorityTreatment,
} from "@repo/app/inbox/components/inbox-v2-design/inbox-v2-design-model";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, within } from "storybook/test";
import { fillScrollToGap } from "./fixtures/inbox-scroll-to-gap";
import { LivePage } from "./live-page";

const INBOX_TAB_WITH_BADGE = /^Inbox\s*\d+$/;
const PRIORITY_TAB = /^Priority\s*\d*$/;
const DESKTOP_APP_GROUP = /Desktop app/;

const meta = {
  title: "Surfaces/Inbox/Round 1 Design",
  component: InboxV2Design,
  tags: ["deprecated"],
  render: (args) => (
    <LivePage activePath="/inbox">
      <InboxV2Design
        key={`${args.feeds}-${args.grouping}-${args.priority}-${args.initialView}`}
        {...args}
      />
    </LivePage>
  ),
  args: {
    feeds: InboxFeedLayout.Tabs,
    grouping: InboxGrouping.Artifact,
    priority: InboxPriorityTreatment.Highlight,
    initialView: InboxDesignView.Inbox,
  },
  argTypes: {
    feeds: {
      control: "inline-radio",
      options: ["tabs", "separate"],
      description: "ISS-13782: one feed with tabs, or two separate feeds.",
    },
    grouping: {
      control: "inline-radio",
      options: ["artifact", "project", "none"],
      description: "ISS-13783: the grouping the list opens with.",
    },
    priority: {
      control: "inline-radio",
      options: ["highlight", "tab", "none"],
      description:
        "ISS-13784: highlighted priority rows, a Priority tab, or none.",
    },
    initialView: {
      control: "inline-radio",
      options: ["priority", "inbox", "activity", "bookmarks", "archive"],
    },
    notifications: { table: { disable: true } },
    activity: { table: { disable: true } },
  },
  parameters: { layout: "fullscreen" },
  beforeEach: fillScrollToGap,
} satisfies Meta<InboxV2DesignProps>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("button", { name: INBOX_TAB_WITH_BADGE })
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      canvasElement.querySelectorAll('[data-highlight="true"]').length
    ).toBeGreaterThan(0);
    await userEvent.click(canvas.getByRole("radio", { name: "By project" }));
    await expect(
      await canvas.findByRole("button", { name: DESKTOP_APP_GROUP })
    ).toHaveAttribute("aria-expanded", "true");
  },
};

export const Empty: Story = {
  args: { notifications: [] },
};

export const ActivityTab: Story = {
  name: "Activity Tab",
  args: { initialView: InboxDesignView.Activity },
};

export const OneFeedWithTabs: Story = {
  name: "One Feed With Tabs",
  args: { feeds: InboxFeedLayout.Tabs },
};

export const TwoFeeds: Story = {
  name: "Two Feeds",
  args: { feeds: InboxFeedLayout.Separate },
};

export const TwoFeedsActivity: Story = {
  name: "Two Feeds Activity",
  args: {
    feeds: InboxFeedLayout.Separate,
    initialView: InboxDesignView.Activity,
  },
};

export const GroupedByArtifact: Story = {
  name: "Grouped By Artifact",
  args: { grouping: InboxGrouping.Artifact },
};

export const GroupedByProject: Story = {
  name: "Grouped By Project",
  args: { grouping: InboxGrouping.Project },
};

export const PriorityHighlight: Story = {
  name: "Priority Highlight",
  args: { priority: InboxPriorityTreatment.Highlight },
};

export const PriorityTab: Story = {
  name: "Priority Tab",
  args: {
    priority: InboxPriorityTreatment.Tab,
    initialView: InboxDesignView.Priority,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("button", { name: PRIORITY_TAB })
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      canvasElement.querySelectorAll('[data-highlight="true"]')
    ).toHaveLength(0);
  },
};

export const NoPriorityHighlight: Story = {
  name: "No Priority Highlight",
  args: { priority: InboxPriorityTreatment.None },
};
