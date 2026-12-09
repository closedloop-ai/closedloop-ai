import {
  InboxArtifactType,
  NotificationCategory,
} from "@repo/app/inbox/components/inbox-v2-notifications/inbox-notifications-fixtures";
import { EMPTY_INBOX_FILTERS } from "@repo/app/inbox/components/inbox-v2-notifications/inbox-notifications-model";
import {
  InboxTab,
  InboxV2Notifications,
} from "@repo/app/inbox/components/inbox-v2-notifications/inbox-v2-notifications";
import {
  InboxUpdateTab,
  InboxV2NotificationsUpdate,
  type InboxV2NotificationsUpdateProps,
} from "@repo/app/inbox/components/inbox-v2-notifications/inbox-v2-notifications-update";
import { INBOX_COPY } from "@repo/app/inbox/lib/inbox-copy";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { fillScrollToGap } from "./fixtures/inbox-scroll-to-gap";
import { InboxLivePage } from "./inbox-live-page";
import { LivePage } from "./live-page";

const INBOX_TAB_WITH_BADGE = /^Inbox\s*\d+$/;
const INBOX_NAV_WITH_BADGE = /^Inbox\s*\d+$/;
const MY_ARTIFACTS_TAB = /^My Artifacts$/;
const UPDATE_TABS = [/^@Mentioned$/, /^Bookmarked$/, /^Archived$/];
const ALL_TAB = /^All$/;
const FILTER_BUTTON = /^Filter$/;

const meta = {
  title: "Surfaces/Inbox/Inbox",
  component: InboxV2NotificationsUpdate,
  tags: ["experimental"],
  render: (args) => <InboxLivePage {...args} />,
  args: {
    initialTab: InboxUpdateTab.All,
    initialSelectedId: null,
  },
  argTypes: {
    initialTab: {
      control: "inline-radio",
      options: ["all", "direct-mentions", "bookmarked", "archived"],
    },
    initialSelectedId: { table: { disable: true } },
    onBadgeCountChange: { table: { disable: true } },
    initialFilters: { table: { disable: true } },
    notifications: { table: { disable: true } },
    ownedArtifacts: { table: { disable: true } },
  },
  parameters: { layout: "fullscreen" },
  beforeEach: fillScrollToGap,
} satisfies Meta<InboxV2NotificationsUpdateProps>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("tab", { name: ALL_TAB })
    ).toHaveAttribute("aria-selected", "true");
    for (const name of UPDATE_TABS) {
      await expect(canvas.getByRole("tab", { name })).toBeInTheDocument();
    }
    await expect(
      await canvas.findByRole("link", { name: INBOX_NAV_WITH_BADGE })
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        canvasElement.querySelector(
          'section[aria-label="Inbox"] li button[aria-expanded]'
        )
      ).toHaveAttribute("aria-expanded", "true")
    );
  },
};

export const Loading: Story = {
  args: { loading: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("status", { name: INBOX_COPY.states.loadingTitle })
    ).toBeInTheDocument();
    await expect(canvas.getByRole("tab", { name: ALL_TAB })).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: FILTER_BUTTON })
    ).toBeVisible();
  },
};

export const Empty: Story = {
  args: { notifications: [] },
};

export const DefaultFirstPass: Story = {
  name: "Default First Pass",
  render: ({ initialTab: _initialTab, ...args }) => (
    <LivePage activePath="/inbox">
      <InboxV2Notifications
        initialTab={InboxTab.Inbox}
        key={args.initialSelectedId}
        {...args}
      />
    </LivePage>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("tab", { name: INBOX_TAB_WITH_BADGE })
    ).toHaveAttribute("aria-selected", "true");
    await expect(
      canvas.getByRole("tab", { name: MY_ARTIFACTS_TAB })
    ).toBeInTheDocument();
    const unread = canvas.getByRole("button", { name: "Unread" });
    await userEvent.click(unread);
    await expect(unread).toHaveAttribute("aria-pressed", "true");
    await expect(
      canvasElement.querySelectorAll('[data-unread="false"]').length
    ).toBe(0);
  },
};

export const DirectMentions: Story = {
  name: "Direct Mentions",
  args: { initialTab: InboxUpdateTab.DirectMentions },
};

export const CombinedFilters: Story = {
  name: "Combined Filters",
  args: {
    initialTab: InboxUpdateTab.DirectMentions,
    initialFilters: {
      ...EMPTY_INBOX_FILTERS,
      categories: [NotificationCategory.Direct],
      projectIds: ["project-artifacts"],
    },
  },
};

export const FromFilter: Story = {
  name: "From Filter",
  args: {
    initialFilters: { ...EMPTY_INBOX_FILTERS, fromIds: ["person-jordan"] },
  },
};

export const ArtifactTypeFilter: Story = {
  name: "Artifact Type Filter",
  args: {
    initialFilters: {
      ...EMPTY_INBOX_FILTERS,
      artifactTypes: [InboxArtifactType.Branch],
    },
  },
};

export const Bookmarked: Story = {
  args: { initialTab: InboxUpdateTab.Bookmarked },
};

export const Archived: Story = {
  args: { initialTab: InboxUpdateTab.Archived },
};

export const SideViewOpen: Story = {
  name: "Side View Open",
  args: { initialSelectedId: "thread-document-1" },
};

export const GitHubComment: Story = {
  name: "GitHub Comment",
  args: { initialSelectedId: "thread-branch-1" },
};

export const OwnershipChange: Story = {
  name: "Ownership Change",
  args: { initialSelectedId: "event-ownership-change" },
};

export const MentionsOnly: Story = {
  name: "Mentions Only",
  args: { initialSelectedId: "thread-issue-2" },
};

export const ResolvedThread: Story = {
  name: "Resolved Thread",
  args: {
    initialFilters: {
      ...EMPTY_INBOX_FILTERS,
      artifactTypes: [InboxArtifactType.Branch],
    },
  },
  play: async ({ canvasElement }) => {
    const resolved = await waitFor(() => {
      const row = canvasElement.querySelector<HTMLElement>(
        'article[data-thread-id="thread-branch-2"]'
      );
      if (!row) {
        throw new Error("resolved row not rendered");
      }
      return row;
    });
    await expect(resolved).toHaveAttribute("data-resolved", "true");
    await expect(within(resolved).getByText("Resolved")).toBeInTheDocument();
  },
};

export const ResolvedThreadOpen: Story = {
  name: "Resolved Thread Open",
  args: {
    initialSelectedId: "thread-branch-2",
    initialFilters: {
      ...EMPTY_INBOX_FILTERS,
      artifactTypes: [InboxArtifactType.Branch],
    },
  },
};

export const NoResults: Story = {
  name: "No Results",
  args: {
    initialTab: InboxUpdateTab.Bookmarked,
    initialFilters: {
      ...EMPTY_INBOX_FILTERS,
      artifactTypes: [InboxArtifactType.Session],
    },
  },
};
