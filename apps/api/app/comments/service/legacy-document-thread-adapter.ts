import type {
  CommentThreadWithComments,
  ThreadSource,
  ThreadStatus,
} from "@repo/api/src/types/comment";
import type { CommentAnchor } from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import { Result } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import {
  type FirstOpenSeedDocument,
  seedLatestVersionOnFirstOpen,
} from "@/app/doc-sync/internal/first-open-seed";
import { docSyncInternalClient } from "@/app/doc-sync/internal/internal-client";
import { isUuid } from "@/lib/is-uuid";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import {
  type CommentViewer,
  createCommentLiveState,
} from "./comment-capabilities";
import type { CommentPresenter } from "./comment-command-lookup";
import type { CommentWritten } from "./comment-command-pipeline";
import { createThread, reply } from "./comment-commands";
import { readThreadAnchor } from "./comment-dto-mapper";
import {
  CommentArtifactType,
  type CommentTarget,
  commentThreadSources,
} from "./comment-target";
import {
  reopenCommentThread,
  resolveCommentThread,
} from "./comment-thread-state-commands";
import {
  type DocumentThreadRead,
  readDocumentThreads,
} from "./legacy-document-thread-read";
import {
  storedThreadSurface,
  threadSourceWhere,
} from "./stored-thread-surface";

export const DocumentAnchorTextError = {
  NotFound: "anchor_text_not_found",
  DocumentMissing: "document_text_missing",
  Unavailable: "document_text_unavailable",
} as const;
export type DocumentAnchorTextError =
  (typeof DocumentAnchorTextError)[keyof typeof DocumentAnchorTextError];

export type DocumentThreadAdapterError =
  | CommentErrorCode
  | DocumentAnchorTextError;

type RecordComment = RecordWriteInTransaction<CommentWritten>;

type ThreadRequest = {
  viewer: CommentViewer;
  artifactId: string;
  threadId: string;
};

export const documentThreadAdapter = {
  async listThreads(
    organizationId: string,
    artifactId: string,
    filter: { source?: ThreadSource; status?: ThreadStatus }
  ): Promise<CommentThreadWithComments[]> {
    const reads = await readDocumentThreads(organizationId, {
      organizationId,
      artifactId,
      status: filter.status,
      comments: { some: { deletedAt: null } },
      AND: [
        { source: threadSourceWhere(DOCUMENT_THREAD_SOURCES) },
        { source: filter.source },
      ],
    });
    return reads.map(withTypedAnchor);
  },

  async createThread(
    input: {
      viewer: CommentViewer;
      document: { id: string; slug: string; latestVersion: number };
      body: string;
      anchorText?: string;
      mentions?: readonly string[];
    },
    recordWrite?: RecordComment
  ): Promise<Result<DocumentThreadCreated, DocumentThreadAdapterError>> {
    const { viewer, document } = input;
    let anchor: CommentAnchor = { kind: CommentAnchorKind.Artifact };
    if (input.anchorText !== undefined) {
      const refused = await findAnchorTextError(
        {
          organizationId: viewer.organizationId,
          slug: document.slug,
          documentId: document.id,
        },
        input.anchorText
      );
      if (refused) {
        return Result.err(refused);
      }
      anchor = {
        kind: CommentAnchorKind.Text,
        documentVersion: document.latestVersion,
        quote: { exact: input.anchorText, prefix: "", suffix: "" },
      };
    }
    const { record, written } = recordingCommentId(recordWrite);
    const created = await createThread(
      {
        viewer,
        target: documentTarget(viewer.organizationId, document.id),
        liveState: createCommentLiveState(viewer),
        anchor,
        body: input.body,
        mentions: input.mentions,
        clientId: null,
        present: presentThreadId,
      },
      record
    );
    return created.ok
      ? Result.ok(writtenIds(created.value.threadId, written))
      : created;
  },

  async replyToThread(
    input: ThreadRequest & { body: string },
    recordWrite?: RecordComment
  ): Promise<Result<DocumentThreadCreated, CommentErrorCode>> {
    const { viewer } = input;
    const located = await locateDocumentThread(input);
    if (!located) {
      return Result.err(CommentErrorCode.NotFound);
    }
    const { record, written } = recordingCommentId(recordWrite);
    const replied = await reply(
      {
        viewer,
        target: documentTarget(viewer.organizationId, input.artifactId),
        liveState: createCommentLiveState(viewer),
        thread: { threadId: located.id },
        body: input.body,
        clientId: null,
        present: presentThreadId,
      },
      record
    );
    return replied.ok
      ? Result.ok(writtenIds(located.addressedAs, written))
      : replied;
  },

  resolveThread(
    input: ThreadRequest,
    recordWrite?: RecordComment
  ): Promise<Result<{ status: ThreadStatus }, CommentErrorCode>> {
    return setThreadStatus(resolveCommentThread, input, recordWrite);
  },

  reopenThread(
    input: ThreadRequest,
    recordWrite?: RecordComment
  ): Promise<Result<{ status: ThreadStatus }, CommentErrorCode>> {
    return setThreadStatus(reopenCommentThread, input, recordWrite);
  },
};

const DOCUMENT_THREAD_SOURCES = commentThreadSources(
  CommentArtifactType.Document
);

const HTTP_NOT_FOUND = 404;
const HTTP_GONE = 410;

function documentTarget(
  organizationId: string,
  artifactId: string
): CommentTarget {
  return {
    organizationId,
    artifactId,
    artifactType: CommentArtifactType.Document,
  };
}

type LocatedThread = {
  id: string;
  source: ThreadSource;
  addressedAs: string;
};

function locateDocumentThread(
  input: ThreadRequest
): Promise<LocatedThread | null> {
  const scope = {
    organizationId: input.viewer.organizationId,
    artifactId: input.artifactId,
    source: threadSourceWhere(DOCUMENT_THREAD_SOURCES),
  };
  const select = { id: true, source: true } as const;
  return withDb(async (db) => {
    const byId = isUuid(input.threadId)
      ? await db.commentThread.findFirst({
          where: { ...scope, id: input.threadId },
          select,
        })
      : null;
    if (byId) {
      return { ...byId, addressedAs: byId.id };
    }
    const byExternalId = await db.commentThread.findFirst({
      where: { ...scope, externalId: input.threadId },
      select,
    });
    return byExternalId
      ? { ...byExternalId, addressedAs: input.threadId }
      : null;
  });
}

async function setThreadStatus(
  command: typeof resolveCommentThread,
  input: ThreadRequest,
  recordWrite: RecordComment | undefined
): Promise<Result<{ status: ThreadStatus }, CommentErrorCode>> {
  const located = await locateDocumentThread(input);
  if (!located) {
    return Result.err(CommentErrorCode.NotFound);
  }
  return command(
    {
      viewer: input.viewer,
      threadId: located.id,
      located: {
        target: documentTarget(input.viewer.organizationId, input.artifactId),
        source: located.source,
      },
      present: presentThreadStatus,
    },
    recordWrite
  );
}

async function findAnchorTextError(
  document: FirstOpenSeedDocument,
  anchorText: string
): Promise<DocumentAnchorTextError | null> {
  const client = docSyncInternalClient();
  const roomId = generateDocumentRoomId(document.organizationId, document.slug);
  let read = await client.readText(roomId);
  if (!read.ok && read.status === HTTP_NOT_FOUND) {
    await seedLatestVersionOnFirstOpen(document);
    read = await client.readText(roomId);
  }
  if (read.ok) {
    return read.value.text.includes(anchorText)
      ? null
      : DocumentAnchorTextError.NotFound;
  }
  return read.status === HTTP_NOT_FOUND || read.status === HTTP_GONE
    ? DocumentAnchorTextError.DocumentMissing
    : DocumentAnchorTextError.Unavailable;
}

function withTypedAnchor(read: DocumentThreadRead): CommentThreadWithComments {
  const { thread, source } = read;
  if (storedThreadSurface({ source, metadata: thread.metadata }) === null) {
    return thread;
  }
  const anchor = readThreadAnchor({
    id: thread.id,
    organizationId: thread.organizationId,
    source,
    anchor: read.anchor,
  });
  if (!anchor) {
    return thread;
  }
  return {
    ...thread,
    anchor,
    ...(read.anchorState === null ? {} : { anchorState: read.anchorState }),
  };
}

const presentThreadId: CommentPresenter<{ threadId: string }> = (
  _db,
  { threadId }
) => Promise.resolve({ threadId });

const presentThreadStatus: CommentPresenter<{ status: ThreadStatus }> = (
  db,
  { threadId }
) =>
  db.commentThread.findUnique({
    where: { id: threadId },
    select: { status: true },
  });

function recordingCommentId(recordWrite: RecordComment | undefined): {
  record: RecordComment;
  written: { commentId: string | null };
} {
  const written: { commentId: string | null } = { commentId: null };
  const record: RecordComment = async (tx, value) => {
    written.commentId = value.commentId;
    await recordWrite?.(tx, value);
  };
  return { record, written };
}

function writtenIds(
  threadId: string,
  written: { commentId: string | null }
): DocumentThreadCreated {
  if (written.commentId === null) {
    throw new Error("Comment write committed without naming its comment");
  }
  return { threadId, commentId: written.commentId };
}

export type DocumentThreadCreated = { threadId: string; commentId: string };
