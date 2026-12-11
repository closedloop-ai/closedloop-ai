import { CommentTargetType } from "@repo/api/src/types/comment";
import {
  createTraceCommentsGetHandler,
  createTraceCommentsPostHandler,
} from "@/app/trace-comments/route-handlers";

export const maxDuration = 300;

export const GET = createTraceCommentsGetHandler(CommentTargetType.Branch, {
  allowBranchSessions: true,
});
export const POST = createTraceCommentsPostHandler(CommentTargetType.Branch);
