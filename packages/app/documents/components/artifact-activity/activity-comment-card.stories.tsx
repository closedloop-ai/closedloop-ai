import { ActivityCommentCard } from "@repo/app/documents/components/feed-sidebar/sources/activity-card";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, within } from "storybook/test";
import {
  ACTIVITY_FIXTURE_NOW,
  ACTIVITY_QUERY_DATA,
  COMMENT_LONG,
  COMMENT_SHORT,
  COMMENT_UNAVAILABLE,
} from "./activity-catalog.fixtures";
import {
  type ActivityTimelineRow,
  ActivityTimelineRowKind,
} from "./activity-timeline";

const meta = {
  title: "Composites/Shared/Activity/Activity Comment Card",
  component: ActivityCommentCard,
  tags: ["stable", "autodocs"],
  parameters: {
    layout: "padded",
    appCore: { queryData: ACTIVITY_QUERY_DATA },
  },
  decorators: [
    (Story) => (
      <div className="max-w-2xl">
        <Story />
      </div>
    ),
  ],
  argTypes: {
    body: { control: "text" },
    unavailable: { control: "boolean" },
    authorId: { control: false },
    createdAt: { control: false },
    href: { control: false },
    now: { control: false },
  },
  args: {
    ...commentArgs(COMMENT_SHORT),
    now: ACTIVITY_FIXTURE_NOW,
  },
} satisfies Meta<typeof ActivityCommentCard>;

export default meta;
type Story = StoryObj<typeof meta>;

function commentArgs(row: ActivityTimelineRow) {
  if (row.kind !== ActivityTimelineRowKind.Comment) {
    throw new Error("Activity Comment Card stories render comment rows only");
  }
  return {
    authorId: row.authorId,
    createdAt: row.createdAt,
    href: row.href,
    body: row.body,
    unavailable: row.unavailable ?? false,
  };
}

export const Short: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Jake Morrison")).toBeVisible();
    await expect(
      canvas.getByRole("link", { name: "View comment" })
    ).toHaveAttribute("href", "#comment-cm-short");
    await userEvent.click(canvas.getByRole("button", { name: "More actions" }));
    const menu = within(canvasElement.ownerDocument.body);
    await expect(menu.getAllByRole("menuitem")).toHaveLength(1);
    await expect(menu.getByRole("menuitem")).toHaveTextContent("Copy link");
    await userEvent.keyboard("{Escape}");
  },
};

export const Unavailable: Story = {
  args: commentArgs(COMMENT_UNAVAILABLE),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText("This comment is no longer available.")
    ).toBeVisible();
    await expect(
      canvas.queryByRole("link", { name: "View comment" })
    ).toBeNull();
    await expect(
      canvas.queryByRole("button", { name: "More actions" })
    ).toBeNull();
  },
};

export const Long: Story = {
  args: commentArgs(COMMENT_LONG),
};

export const Dark: Story = {
  args: commentArgs(COMMENT_LONG),
  globals: { theme: "dark" },
};
