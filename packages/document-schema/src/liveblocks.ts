import { type Attribute, Mark, mergeAttributes, Node } from "@tiptap/core";

export const LiveblocksSchemaName = {
  CommentMark: "liveblocksCommentMark",
  Mention: "liveblocksMention",
  GroupMention: "liveblocksGroupMention",
} as const;

export type LiveblocksSchemaName =
  (typeof LiveblocksSchemaName)[keyof typeof LiveblocksSchemaName];

export const COMMENT_MARK_THREAD_ID_ATTRIBUTE = "data-lb-thread-id";
export const COMMENT_MARK_ORPHAN_ATTRIBUTE = "data-orphan";

export const LiveblocksCommentMark = Mark.create({
  name: LiveblocksSchemaName.CommentMark,
  excludes: "",
  inclusive: false,
  keepOnSplit: true,

  parseHTML() {
    return [{ tag: `span[${COMMENT_MARK_THREAD_ID_ATTRIBUTE}]` }];
  },

  addAttributes() {
    return {
      orphan: {
        default: false,
        parseHTML: (element) =>
          !!element.getAttribute(COMMENT_MARK_ORPHAN_ATTRIBUTE),
        renderHTML: (attributes) =>
          attributes.orphan ? { [COMMENT_MARK_ORPHAN_ATTRIBUTE]: "true" } : {},
      },
      threadId: {
        default: "",
        parseHTML: (element) =>
          element.getAttribute(COMMENT_MARK_THREAD_ID_ATTRIBUTE),
        renderHTML: (attributes) => ({
          [COMMENT_MARK_THREAD_ID_ATTRIBUTE]: attributes.threadId,
        }),
      },
    };
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        class: "lb-root lb-tiptap-thread-mark",
      }),
      0,
    ];
  },
});

const idAttribute: Attribute = {
  default: null,
  parseHTML: (element) => element.getAttribute("data-id"),
  renderHTML: (attributes) =>
    attributes.id ? { "data-id": attributes.id } : {},
};

const notificationIdAttribute: Attribute = {
  default: null,
  parseHTML: (element) => element.getAttribute("data-notification-id"),
  renderHTML: (attributes) =>
    attributes.notificationId
      ? { "data-notification-id": attributes.notificationId }
      : {},
};

const userIdsAttribute: Attribute = {
  default: undefined,
  parseHTML: (element) => parseUserIds(element.getAttribute("data-user-ids")),
  renderHTML: (attributes) =>
    Array.isArray(attributes.userIds)
      ? { "data-user-ids": JSON.stringify(attributes.userIds) }
      : {},
};

export const LiveblocksMentionNode = createMentionNode(
  LiveblocksSchemaName.Mention,
  "liveblocks-mention",
  { id: idAttribute, notificationId: notificationIdAttribute }
);

export const LiveblocksGroupMentionNode = createMentionNode(
  LiveblocksSchemaName.GroupMention,
  "liveblocks-group-mention",
  {
    id: idAttribute,
    userIds: userIdsAttribute,
    notificationId: notificationIdAttribute,
  }
);

export const liveblocksSchemaExtensions = [
  LiveblocksCommentMark,
  LiveblocksMentionNode,
  LiveblocksGroupMentionNode,
];

function createMentionNode(
  name: LiveblocksSchemaName,
  tag: string,
  attributes: Record<string, Attribute>
) {
  return Node.create({
    name,
    group: "inline",
    inline: true,
    selectable: true,
    atom: true,
    priority: 101,

    parseHTML() {
      return [{ tag }];
    },

    renderHTML({ HTMLAttributes }) {
      return [tag, mergeAttributes(HTMLAttributes)];
    },

    addAttributes() {
      return attributes;
    },
  });
}

function parseUserIds(value: string | null): unknown[] | undefined {
  if (!value) {
    return;
  }
  try {
    const userIds: unknown = JSON.parse(value);
    return Array.isArray(userIds) ? userIds : undefined;
  } catch {
    return;
  }
}
