import type { ResolveInlineImagesResponse } from "@repo/api/src/types/attachment";
import type {
  CommentAttachmentUpload,
  CommentDraftAttachmentCompleted,
  CommentDraftAttachmentUpload,
  CreateCommentDraftAttachmentRequest,
} from "@repo/api/src/types/comment-attachment-transfer";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import type {
  CommentReactionEmoji,
  CommentThreadDto,
  CreateCommentThreadRequest,
  EditCommentRequest,
  ReplyToCommentThreadRequest,
} from "@repo/api/src/types/comment-thread-dto";
import { Result } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import { branchHasCloudEligibility } from "@/app/branches/branch-stored-gate-sql";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import type { CreateCommentAttachmentRequest } from "../comment-attachment-request";
import {
  attachmentDownloadUrl,
  type CommentAttachmentUploadError,
  completeUpload,
  createUpload,
} from "./comment-attachment-commands";
import { removeUpload } from "./comment-attachment-removal";
import {
  type CommentViewer,
  createCommentLiveState,
} from "./comment-capabilities";
import type { CommentWritten } from "./comment-command-pipeline";
import { createThread, reply } from "./comment-commands";
import {
  completeDraftUpload,
  createDraftUpload,
  resolveCommentAttachments,
} from "./comment-draft-attachment-commands";
import {
  type CommentDeleteResult,
  deleteComment,
  editComment,
} from "./comment-edit-commands";
import { addReaction, removeReaction } from "./comment-reaction-commands";
import { presentCommentThreadDto } from "./comment-read";
import {
  CommentArtifactType,
  type CommentTarget,
  resolveCommentIdTarget,
  resolveCommentTarget,
  resolveThreadCommentTarget,
  type SourcedCommentTarget,
} from "./comment-target";
import {
  reopenCommentThread,
  resolveCommentThread,
  retrySync,
} from "./comment-thread-state-commands";

type ThreadResult = Promise<Result<CommentThreadDto, CommentErrorCode>>;

type RecordComment = RecordWriteInTransaction<CommentWritten>;

export const unifiedCommentRequests = {
  async createArtifactCommentThread(
    input: {
      viewer: CommentViewer;
      artifactId: string;
      request: CreateCommentThreadRequest;
    },
    recordWrite?: RecordComment
  ): ThreadResult {
    const resolved = await servedOnly(
      await resolveCommentTarget({
        organizationId: input.viewer.organizationId,
        artifactId: input.artifactId,
      })
    );
    if (!resolved.ok) {
      return resolved;
    }
    const { request } = input;
    return createThread(
      {
        ...actorOn(input.viewer, resolved.value),
        surface: request.surface,
        anchor: request.anchor,
        body: request.body,
        mentions: request.mentions,
        mentionRanges: request.mentionRanges,
        kind: request.kind,
        clientId: request.clientId,
        attachmentIds: request.attachmentIds,
        destination: request.destination,
      },
      recordWrite
    );
  },

  async replyToCommentThread(
    input: {
      viewer: CommentViewer;
      threadId: string;
      request: ReplyToCommentThreadRequest;
    },
    recordWrite?: RecordComment
  ): ThreadResult {
    const located = await locateThread(input);
    if (!located.ok) {
      return located;
    }
    return reply(
      {
        ...actorOn(input.viewer, located.value.target),
        thread: { threadId: input.threadId },
        body: input.request.body,
        mentions: input.request.mentions,
        mentionRanges: input.request.mentionRanges,
        clientId: input.request.clientId,
        attachmentIds: input.request.attachmentIds,
        destination: input.request.destination,
      },
      recordWrite
    );
  },

  async editCommentById(
    input: {
      viewer: CommentViewer;
      commentId: string;
      request: EditCommentRequest;
    },
    recordWrite?: RecordComment
  ): ThreadResult {
    const located = await locateComment(input);
    if (!located.ok) {
      return located;
    }
    return editComment(
      {
        ...actorOn(input.viewer, located.value),
        commentId: input.commentId,
        body: input.request.body,
        mentions: input.request.mentions,
        mentionRanges: input.request.mentionRanges,
        expectedRevision: input.request.expectedRevision,
        attachmentIds: input.request.attachmentIds,
      },
      recordWrite
    );
  },

  async deleteCommentById(
    input: {
      viewer: CommentViewer;
      commentId: string;
    },
    recordWrite?: RecordComment
  ): Promise<Result<CommentDeleteResult, CommentErrorCode>> {
    const located = await locateComment(input);
    if (!located.ok) {
      return located;
    }
    return deleteComment(
      {
        viewer: input.viewer,
        target: located.value,
        commentId: input.commentId,
      },
      recordWrite
    );
  },

  async addReactionByCommentId(
    input: ReactionRequest,
    recordWrite?: RecordComment
  ): ThreadResult {
    const located = await locateComment(input);
    if (!located.ok) {
      return located;
    }
    return addReaction(
      {
        ...actorOn(input.viewer, located.value),
        commentId: input.commentId,
        emoji: input.emoji,
      },
      recordWrite
    );
  },

  async removeReactionByCommentId(
    input: ReactionRequest,
    recordWrite?: RecordComment
  ): ThreadResult {
    const located = await locateComment(input);
    if (!located.ok) {
      return located;
    }
    return removeReaction(
      {
        ...actorOn(input.viewer, located.value),
        commentId: input.commentId,
        emoji: input.emoji,
      },
      recordWrite
    );
  },

  async createCommentAttachmentUploadById(
    input: {
      viewer: CommentViewer;
      commentId: string;
      request: CreateCommentAttachmentRequest;
    },
    recordWrite?: RecordComment
  ): Promise<Result<CommentAttachmentUpload, CommentAttachmentUploadError>> {
    const located = await locateComment(input);
    if (!located.ok) {
      return located;
    }
    return createUpload(
      {
        ...actorOn(input.viewer, located.value),
        commentId: input.commentId,
        request: input.request,
      },
      recordWrite
    );
  },

  async completeCommentAttachmentUploadById(
    input: {
      viewer: CommentViewer;
      attachmentId: string;
    },
    recordWrite?: RecordComment
  ): ThreadResult {
    const located = await locateAttachment(input);
    if (!located.ok) {
      return located;
    }
    return completeUpload(
      {
        ...actorOn(input.viewer, located.value),
        attachmentId: input.attachmentId,
      },
      recordWrite
    );
  },

  async removeCommentAttachmentById(
    input: {
      viewer: CommentViewer;
      attachmentId: string;
    },
    recordWrite?: RecordComment
  ): ThreadResult {
    const located = await locateAttachment(input);
    if (!located.ok) {
      return located;
    }
    return removeUpload(
      {
        ...actorOn(input.viewer, located.value),
        attachmentId: input.attachmentId,
      },
      recordWrite
    );
  },

  async createCommentDraftAttachmentUpload(
    input: {
      viewer: CommentViewer;
      artifactId: string;
      request: CreateCommentDraftAttachmentRequest;
    },
    recordWrite?: RecordComment
  ): Promise<
    Result<CommentDraftAttachmentUpload, CommentAttachmentUploadError>
  > {
    const resolved = await servedOnly(
      await resolveCommentTarget({
        organizationId: input.viewer.organizationId,
        artifactId: input.artifactId,
      })
    );
    if (!resolved.ok) {
      return resolved;
    }
    return createDraftUpload(
      { viewer: input.viewer, target: resolved.value, request: input.request },
      recordWrite
    );
  },

  async completeCommentDraftAttachmentUploadById(
    input: {
      viewer: CommentViewer;
      attachmentId: string;
    },
    recordWrite?: RecordComment
  ): Promise<Result<CommentDraftAttachmentCompleted, CommentErrorCode>> {
    const located = await locateOwnDraft(input);
    if (!located.ok) {
      return located;
    }
    return completeDraftUpload(
      {
        viewer: input.viewer,
        target: located.value,
        attachmentId: input.attachmentId,
      },
      recordWrite
    );
  },

  async resolveCommentAttachmentsByArtifactId(input: {
    viewer: CommentViewer;
    artifactId: string;
    attachmentIds: readonly string[];
  }): Promise<Result<ResolveInlineImagesResponse, CommentErrorCode>> {
    const resolved = await resolveCommentTarget({
      organizationId: input.viewer.organizationId,
      artifactId: input.artifactId,
    });
    if (!resolved.ok) {
      return resolved;
    }
    const images = await resolveCommentAttachments({
      viewer: input.viewer,
      target: resolved.value,
      attachmentIds: input.attachmentIds,
    });
    return images ? Result.ok(images) : Result.err(CommentErrorCode.NotFound);
  },

  getCommentAttachmentDownloadUrl(input: {
    viewer: CommentViewer;
    attachmentId: string;
  }): Promise<Result<string, CommentErrorCode>> {
    return attachmentDownloadUrl(input);
  },

  async resolveCommentThreadById(
    input: {
      viewer: CommentViewer;
      threadId: string;
    },
    recordWrite?: RecordComment
  ): ThreadResult {
    const located = await locateThread(input);
    if (!located.ok) {
      return located;
    }
    const { liveState, present } = actorOn(input.viewer, located.value.target);
    return resolveCommentThread(
      {
        ...input,
        located: located.value,
        liveState,
        present,
      },
      recordWrite
    );
  },

  async reopenCommentThreadById(
    input: {
      viewer: CommentViewer;
      threadId: string;
    },
    recordWrite?: RecordComment
  ): ThreadResult {
    const located = await locateThread(input);
    if (!located.ok) {
      return located;
    }
    const { liveState, present } = actorOn(input.viewer, located.value.target);
    return reopenCommentThread(
      {
        ...input,
        located: located.value,
        liveState,
        present,
      },
      recordWrite
    );
  },

  async retryCommentThreadSync(
    input: {
      viewer: CommentViewer;
      threadId: string;
    },
    recordWrite?: RecordComment
  ): ThreadResult {
    const located = await locateThread(input);
    if (!located.ok) {
      return located;
    }
    return retrySync(
      {
        ...actorOn(input.viewer, located.value.target),
        comment: { threadId: input.threadId },
      },
      recordWrite
    );
  },
};

function actorOn(viewer: CommentViewer, target: CommentTarget) {
  const liveState = createCommentLiveState(viewer);
  return {
    viewer,
    target,
    liveState,
    present: presentCommentThreadDto({ viewer, target, liveState }),
  };
}

async function locateThread(input: {
  viewer: CommentViewer;
  threadId: string;
}): Promise<Result<SourcedCommentTarget, CommentErrorCode>> {
  const located = await resolveThreadCommentTarget({
    organizationId: input.viewer.organizationId,
    threadId: input.threadId,
  });
  if (!located.ok) {
    return located;
  }
  const served = await servedOnly(Result.ok(located.value.target));
  return served.ok ? located : served;
}

async function locateComment(input: {
  viewer: CommentViewer;
  commentId: string;
}): Promise<Result<CommentTarget, CommentErrorCode>> {
  const located = await resolveCommentIdTarget({
    organizationId: input.viewer.organizationId,
    commentId: input.commentId,
  });
  return servedOnly(located.ok ? Result.ok(located.value.target) : located);
}

async function locateAttachment(input: {
  viewer: CommentViewer;
  attachmentId: string;
}): Promise<Result<CommentTarget, CommentErrorCode>> {
  const owner = await withDb((db) =>
    db.commentAttachment.findFirst({
      where: {
        id: input.attachmentId,
        comment: { thread: { organizationId: input.viewer.organizationId } },
      },
      select: { commentId: true },
    })
  );
  return owner?.commentId
    ? locateComment({ viewer: input.viewer, commentId: owner.commentId })
    : Result.err(CommentErrorCode.NotFound);
}

async function locateOwnDraft(input: {
  viewer: CommentViewer;
  attachmentId: string;
}): Promise<Result<CommentTarget, CommentErrorCode>> {
  const draft = await withDb((db) =>
    db.commentAttachment.findFirst({
      where: {
        id: input.attachmentId,
        commentId: null,
        draftOwnerId: input.viewer.userId,
        artifact: { organizationId: input.viewer.organizationId },
      },
      select: { artifactId: true },
    })
  );
  if (!draft?.artifactId) {
    return Result.err(CommentErrorCode.NotFound);
  }
  return servedOnly(
    await resolveCommentTarget({
      organizationId: input.viewer.organizationId,
      artifactId: draft.artifactId,
    })
  );
}

async function servedOnly(
  resolved: Result<CommentTarget, CommentErrorCode>
): Promise<Result<CommentTarget, CommentErrorCode>> {
  if (
    !resolved.ok ||
    resolved.value.artifactType !== CommentArtifactType.Branch
  ) {
    return resolved;
  }
  const { organizationId, artifactId } = resolved.value;
  const served = await withDb((db) =>
    branchHasCloudEligibility(db, organizationId, artifactId)
  );
  return served ? resolved : Result.err(CommentErrorCode.NotFound);
}

type ReactionRequest = {
  viewer: CommentViewer;
  commentId: string;
  emoji: CommentReactionEmoji;
};
