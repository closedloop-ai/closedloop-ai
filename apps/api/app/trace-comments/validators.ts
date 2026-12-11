import {
  CommentTargetType,
  TRACE_COMMENT_LIST_MAX_LIMIT,
  TRACE_COMMENT_LIST_MAX_OFFSET,
} from "@repo/api/src/types/comment";
import { z } from "zod";

export const traceCommentListQuerySchema = z.object({
  resolved: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
  targetType: z
    .enum([CommentTargetType.Session, CommentTargetType.Branch])
    .optional(),
  authorId: z.string().uuid().optional(),
  sessionId: z.string().uuid().optional(),
  limit: z.coerce
    .number()
    .int()
    .positive()
    .max(TRACE_COMMENT_LIST_MAX_LIMIT)
    .optional(),
  offset: z.coerce
    .number()
    .int()
    .nonnegative()
    .max(TRACE_COMMENT_LIST_MAX_OFFSET)
    .optional(),
  cursor: z.coerce
    .number()
    .int()
    .nonnegative()
    .max(TRACE_COMMENT_LIST_MAX_OFFSET)
    .optional(),
});
