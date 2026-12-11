import type {
  TraceComment,
  TraceCommentReply,
} from "@repo/api/src/types/comment";

export type {
  TraceCommentDraft,
  TraceTextAnchor,
} from "@repo/api/src/types/comment";

export type TraceCommentItem = Omit<TraceComment, "replies"> & {
  createdAtLabel: string;
  replies: TraceCommentReplyItem[];
};

export type TraceCommentReplyItem = TraceCommentReply & {
  createdAtLabel: string;
};
