import { NotificationType } from "@repo/api/src/types/notification";
import type { Meta, StoryObj } from "@storybook/react";
import { INBOX_COPY } from "../lib/inbox-copy";
import { InboxReasonBadge } from "./inbox-reason-badge";

const TYPES = [
  NotificationType.Mention,
  NotificationType.ThreadReply,
  NotificationType.SubscribedArtifactComment,
  NotificationType.ReviewRequest,
  NotificationType.OwnershipChange,
  NotificationType.CollaboratorAdded,
] as const;

// Preview: inbox-nav is off in production
const meta: Meta<typeof InboxReasonBadge> = {
  title: "Composites/Inbox/Inbox/Inbox Reason Badge",
  component: InboxReasonBadge,
  tags: ["preview"],
  argTypes: {
    type: {
      control: "select",
      options: [
        "mention",
        "thread_reply",
        "subscribed_artifact_comment",
        "review_request",
        "ownership_change",
        "collaborator_added",
      ],
    },
    label: { control: "text" },
  },
  args: {
    type: NotificationType.Mention,
    label: INBOX_COPY.reasons[NotificationType.Mention],
  },
};

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const AllTypes: Story = {
  render: () => (
    <div className="flex flex-wrap gap-1.5">
      {TYPES.map((type) => (
        <InboxReasonBadge
          key={type}
          label={INBOX_COPY.reasons[type]}
          type={type}
        />
      ))}
    </div>
  ),
};
