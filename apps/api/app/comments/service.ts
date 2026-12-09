import {
  completeUpload,
  createUpload,
} from "./service/comment-attachment-commands";
import { removeUpload } from "./service/comment-attachment-removal";
import { createThread, reply } from "./service/comment-commands";
import { sweepExpiredCommentDraftAttachments } from "./service/comment-draft-attachment-sweep";
import { deleteComment, editComment } from "./service/comment-edit-commands";
import {
  addReaction,
  removeReaction,
} from "./service/comment-reaction-commands";
import { getThread, listArtifactComments } from "./service/comment-read";
import {
  markSyncAbandoned,
  reanchor,
  reopenCommentThread,
  resolveCommentThread,
  retrySync,
} from "./service/comment-thread-state-commands";
import { applyExternal } from "./service/github/apply-external";
import { listAllTraceComments } from "./service/trace-comment-aggregate-read";
import { unifiedCommentRequests } from "./service/unified-comment-requests";

export const commentsService = {
  createThread,
  reply,
  editComment,
  deleteComment,
  addReaction,
  removeReaction,
  createUpload,
  completeUpload,
  removeUpload,
  resolveCommentThread,
  reopenCommentThread,
  retrySync,
  markSyncAbandoned,
  reanchor,
  applyExternal,
  listArtifactComments,
  getThread,
  listAllTraceComments,
  sweepExpiredCommentDraftAttachments,
  ...unifiedCommentRequests,
};
