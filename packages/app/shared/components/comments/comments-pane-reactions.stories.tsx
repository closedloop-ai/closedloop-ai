import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import {
  type CommentAttachmentDto,
  CommentReactionEmoji,
} from "@repo/api/src/types/comment-thread-dto";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import {
  REMOVE_ATTACHMENT_LABEL,
  reactionDescription,
} from "./comment-control-labels";
import {
  capabilitiesFor,
  FULL_CAPABILITIES,
  makeComment,
  makeThread,
  READ_ONLY_CAPABILITIES,
} from "./comments-pane.fixtures";
import { PaneHost, type PaneStoryArgs } from "./comments-pane.story-fixtures";
import {
  CommentsPaneLayout,
  CommentsPaneLoadStatus,
  NO_ANCHOR_STATE_LABELS,
} from "./comments-pane-model";

const SYNCED_EMOJI = "\u{1F64F}";

const SPEC: CommentAttachmentDto = {
  downloadPath: "/comments/attachments/att-1",
  id: "att-1",
  mimeType: "application/pdf",
  name: "spec.pdf",
  size: 48_213,
};

const LONG_NAMED: CommentAttachmentDto = {
  downloadPath: "/comments/attachments/att-2",
  id: "att-2",
  mimeType: "image/png",
  name: "comments-pane-reaction-row-at-the-narrowest-rail-width.png",
  size: 1_204_337,
};

const REACTED_THREAD = makeThread({
  id: "thread-reactions",
  comments: [
    makeComment({
      attachments: [SPEC, LONG_NAMED],
      body: "Root comment with files and reactions.",
      id: "comment-reactions-root",
      reactions: [
        {
          emoji: CommentReactionEmoji.ThumbsUp,
          userIds: ["user-jordan", "user-sam"],
          viewerReacted: true,
        },
        {
          emoji: CommentReactionEmoji.Heart,
          userIds: ["user-sam"],
          viewerReacted: false,
        },
        { emoji: SYNCED_EMOJI, userIds: ["user-sam"], viewerReacted: false },
        {
          emoji: CommentReactionEmoji.Rocket,
          userIds: ["user-sam", "user-alex", "user-kai"],
          viewerReacted: false,
        },
      ],
      threadId: "thread-reactions",
    }),
    makeComment({
      attachments: [SPEC],
      body: "Reply with one file.",
      id: "comment-reactions-reply",
      threadId: "thread-reactions",
    }),
  ],
});

const LONG_AUTHOR_THREAD = {
  ...REACTED_THREAD,
  comments: REACTED_THREAD.comments.map((comment, index) =>
    index === 0
      ? {
          ...comment,
          author: { ...comment.author, name: "Bartholomew Featherstonehaugh" },
        }
      : comment
  ),
};

const meta = {
  title: "Composites/Shared/Artifact Detail/Comments Pane Reactions",
  component: PaneHost,
  tags: ["stable"],
  parameters: { layout: "fullscreen" },
  argTypes: {
    capabilities: { control: "object" },
    threads: { control: "object" },
    width: { control: { type: "number", min: 280, max: 560, step: 16 } },
  },
  args: {
    anchorStateLabels: NO_ANCHOR_STATE_LABELS,
    capabilities: capabilitiesFor(CommentPolicyKey.NativeDocument),
    layout: CommentsPaneLayout.Wide,
    loadStatus: CommentsPaneLoadStatus.Ready,
    onEdit: fn(),
    onOpenAttachment: fn(),
    onOpenChange: fn(),
    onSelectThread: fn(),
    onToggleReaction: fn(),
    onWidthChange: fn(),
    open: true,
    threads: [REACTED_THREAD],
    width: 360,
  },
  render: (args) => <PaneHost {...args} />,
} satisfies Meta<PaneStoryArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const body = () => within(document.body);

export const ReactionsAndFiles: Story = {
  play: async () => {
    await expect(
      body().getByRole("button", {
        name: reactionDescription(CommentReactionEmoji.ThumbsUp, 2),
      })
    ).toHaveAttribute("aria-pressed", "true");
    await expect(body().getByText(SYNCED_EMOJI)).toBeVisible();
    await expect(body().getByText(LONG_NAMED.name)).toBeVisible();
  },
};

export const ReactionsAndFilesNarrow: Story = {
  args: {
    capabilities: { ...FULL_CAPABILITIES, attach: true, react: true },
    onDelete: fn(),
    onResolve: fn(),
    threads: [LONG_AUTHOR_THREAD],
    width: 280,
  },
  play: async () => {
    const editButtons = body().getAllByRole("button", { name: "Edit comment" });
    await expect(editButtons).toHaveLength(2);
    for (const edit of editButtons) {
      const controls = edit.closest<HTMLElement>("[data-comment-control]");
      const header = controls?.parentElement?.firstElementChild;
      if (!(controls && header) || controls === header) {
        throw new Error("The comment's author line did not render.");
      }
      if (controls.getBoundingClientRect().width > 0) {
        for (const text of textLeaves(header)) {
          await expect(
            overlaps(renderedText(text), controls.getBoundingClientRect())
          ).toBe(false);
        }
        const controlsBottom = controls.getBoundingClientRect().bottom;
        const headerTop = header.getBoundingClientRect().top;
        const avatar = header.firstElementChild?.getBoundingClientRect();
        const author = header.lastElementChild?.getBoundingClientRect();
        await expect(controlsBottom).toBeLessThanOrEqual(headerTop);
        await expect(
          Math.abs(verticalCenter(author) - verticalCenter(avatar))
        ).toBeLessThanOrEqual(0.5);
      }
    }
  },
};

export const ReactionsWithoutReact: Story = {
  args: { capabilities: READ_ONLY_CAPABILITIES },
  play: async () => {
    await expect(
      body().queryByRole("button", {
        name: reactionDescription(CommentReactionEmoji.ThumbsUp, 2),
      })
    ).toBeNull();
  },
};

export const EditingFiles: Story = {
  play: async () => {
    const [editRoot] = body().getAllByRole("button", { name: "Edit comment" });
    if (!editRoot) {
      throw new Error("The root comment has no edit control.");
    }
    await userEvent.click(editRoot);
    await expect(
      await body().findAllByRole("button", { name: REMOVE_ATTACHMENT_LABEL })
    ).toHaveLength(2);
  },
};

export const ImageFilePreview: Story = {
  args: {
    attachmentPreviewUrl: ({ id }) =>
      id === LONG_NAMED.id ? STORY_IMAGE_URL : undefined,
  },
  play: async () => {
    await userEvent.click(
      body().getByRole("button", { name: LONG_NAMED.name })
    );
    await expect(
      within(
        await body().findByRole("dialog", { name: LONG_NAMED.name })
      ).getByRole("img", { name: LONG_NAMED.name })
    ).toBeVisible();
  },
};

const STORY_IMAGE_URL = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#94a3b8"/><rect x="40" y="40" width="560" height="64" rx="8" fill="#e2e8f0"/></svg>'
)}`;

function textLeaves(root: Element): Element[] {
  return [...root.querySelectorAll("*")].filter(
    (element) =>
      element.childElementCount === 0 && Boolean(element.textContent?.trim())
  );
}

function renderedText(element: Element): DOMRect {
  const range = document.createRange();
  range.selectNodeContents(element);
  return range.getBoundingClientRect();
}

function overlaps(one: DOMRect, two: DOMRect): boolean {
  const width = Math.min(one.right, two.right) - Math.max(one.left, two.left);
  const height = Math.min(one.bottom, two.bottom) - Math.max(one.top, two.top);
  return width > 0.5 && height > 0.5;
}

function verticalCenter(box: DOMRect | undefined): number {
  return box ? (box.top + box.bottom) / 2 : Number.NaN;
}
