"use client";

import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import { useMutation } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { ApiError } from "../api/api-error";
import type { CommentsPaneCallbacks } from "../components/comments/comments-pane-contract";
import {
  attachActionKey,
  deleteActionKey,
  editDraftKey,
  NEW_THREAD_DRAFT_KEY,
  openAttachmentActionKey,
  reactionActionKey,
  removeAttachmentActionKey,
  reopenActionKey,
  replyDraftKey,
  resolveActionKey,
  retrySyncActionKey,
} from "../components/comments/comments-pane-model";
import { mentionRangesField } from "../lib/mentions";
import { openDownloadUrl } from "../lib/open-download-url";
import type { ArtifactCommentsTarget } from "./artifact-comments-cache";
import {
  type ArtifactCommentsStore,
  refreshThread,
} from "./artifact-comments-store";
import {
  repliedCommentId,
  uploadCommentAttachments,
} from "./comment-attachment-uploads";
import type { CommentsDataSource } from "./comments-data-source";

type ArtifactCommentWriteKey =
  | "onCreateThread"
  | "onReply"
  | "onEdit"
  | "onDelete"
  | "onResolve"
  | "onReopen"
  | "onRetrySync";

type WriteCallbacks<Key extends keyof CommentsPaneCallbacks> = {
  [K in Key]-?: (
    ...args: Parameters<NonNullable<CommentsPaneCallbacks[K]>>
  ) => Promise<void>;
};

export type ArtifactCommentWrites = WriteCallbacks<ArtifactCommentWriteKey>;

export type ArtifactCommentItemWrites = WriteCallbacks<
  "onToggleReaction" | "onOpenAttachment"
>;

export function useArtifactCommentWrites({
  dataSource,
  store,
  target,
  artifactId,
}: {
  dataSource: CommentsDataSource;
  store: ArtifactCommentsStore;
  target: ArtifactCommentsTarget;
  artifactId: string | null;
}): {
  writes: ArtifactCommentWrites & ArtifactCommentItemWrites;
  pendingKeys: readonly string[];
} {
  const identity = `${target.id}|${target.surface ?? ""}`;
  const inFlight = useRef(new Map<string, Promise<void>>());
  const clientIds = useRef(new Map<string, SentSubmission>());
  const attachBatches = useRef(0);
  const [pending, setPending] = useState<readonly string[]>([]);
  const { mutateAsync } = useMutation({
    mutationFn: (write: () => Promise<void>) => write(),
  });

  const submit = useCallback(
    (key: string, write: () => Promise<void>): Promise<void> => {
      const scopedKey = `${identity}|${key}`;
      const running = inFlight.current.get(scopedKey);
      if (running) {
        return running;
      }
      const publish = () => setPending([...inFlight.current.keys()]);
      const promise = mutateAsync(write).finally(() => {
        inFlight.current.delete(scopedKey);
        publish();
      });
      inFlight.current.set(scopedKey, promise);
      publish();
      return promise;
    },
    [identity, mutateAsync]
  );

  const writes = useMemo<
    ArtifactCommentWrites & ArtifactCommentItemWrites
  >(() => {
    const patch = async (request: () => Promise<CommentThreadDto>) => {
      const start = store.begin();
      store.upsert(start, await request());
    };
    const sendFor = (
      key: string,
      submission: object,
      readHeld: () => readonly string[] = () => []
    ): SentSubmission => {
      const scopedKey = `${identity}|${key}`;
      const submitted = JSON.stringify(submission);
      const existing = clientIds.current.get(scopedKey);
      if (existing?.submission === submitted) {
        return existing;
      }
      const minted = {
        submission: submitted,
        clientId: globalThis.crypto.randomUUID(),
        heldCommentIds: readHeld(),
      };
      clientIds.current.set(scopedKey, minted);
      return minted;
    };
    const landed = (key: string) =>
      clientIds.current.delete(`${identity}|${key}`);
    const attachTo = (
      commentId: string | undefined,
      files?: readonly File[]
    ) => {
      if (!files?.length) {
        return;
      }
      attachBatches.current += 1;
      submit(
        attachActionKey(commentId ?? "", attachBatches.current),
        async () => {
          if (!commentId) {
            throw new Error("The written comment was not in its response.");
          }
          const start = store.begin();
          await uploadCommentAttachments(
            dataSource,
            commentId,
            files,
            (thread) => store.upsert(start, thread)
          );
        }
      ).catch(() => undefined);
    };
    const detach = (attachmentIds?: readonly string[]) => {
      for (const attachmentId of attachmentIds ?? []) {
        submit(removeAttachmentActionKey(attachmentId), () =>
          patch(() => dataSource.removeAttachment(attachmentId))
        ).catch(() => undefined);
      }
    };
    return {
      onCreateThread: ({
        anchor,
        attachments,
        body,
        kind,
        mentions,
        mentionRanges,
      }) =>
        submit(NEW_THREAD_DRAFT_KEY, async () => {
          const start = store.begin();
          const draft = {
            anchor,
            body,
            ...(kind ? { kind } : {}),
            ...(mentions ? { mentions } : {}),
            ...mentionRangesField(mentionRanges),
            ...(target.surface ? { surface: target.surface } : {}),
          };
          const created = await dataSource.createThread(
            artifactId ?? target.id,
            {
              ...draft,
              clientId: sendFor(NEW_THREAD_DRAFT_KEY, draft).clientId,
            }
          );
          landed(NEW_THREAD_DRAFT_KEY);
          store.upsert(start, created);
          attachTo(created.comments[0]?.id, attachments);
        }),
      onReply: (threadId, { attachments, body, mentions, mentionRanges }) => {
        const key = replyDraftKey(threadId);
        return submit(key, async () => {
          const draft = {
            body,
            ...(mentions ? { mentions } : {}),
            ...mentionRangesField(mentionRanges),
          };
          const sent = sendFor(key, draft, () =>
            heldCommentIds(store, threadId)
          );
          const start = store.begin();
          const replied = await dataSource.reply(threadId, {
            ...draft,
            clientId: sent.clientId,
          });
          store.upsert(start, replied);
          landed(key);
          attachTo(
            repliedCommentId(sent.heldCommentIds, replied) ?? undefined,
            attachments
          );
        });
      },
      onEdit: (
        commentId,
        {
          attachments,
          body,
          expectedRevision,
          mentions,
          mentionRanges,
          removedAttachmentIds,
        }
      ) =>
        submit(editDraftKey(commentId), async () => {
          const start = store.begin();
          try {
            store.upsert(
              start,
              await dataSource.update(commentId, {
                body,
                expectedRevision,
                ...(mentions ? { mentions } : {}),
                ...mentionRangesField(mentionRanges),
              })
            );
          } catch (error) {
            const threadId = staleRevisionThreadId(error, store, commentId);
            if (threadId) {
              await refreshThread(dataSource, store, threadId).catch(
                () => undefined
              );
            }
            throw error;
          }
          detach(removedAttachmentIds);
          attachTo(commentId, attachments);
        }),
      onDelete: ({ commentId, threadId }) =>
        submit(deleteActionKey(commentId), async () => {
          await dataSource.delete(commentId);
          await refreshThread(dataSource, store, threadId).catch(
            () => undefined
          );
        }),
      onResolve: (threadId) =>
        submit(resolveActionKey(threadId), () =>
          patch(() => dataSource.resolve(threadId))
        ),
      onReopen: (threadId) =>
        submit(reopenActionKey(threadId), () =>
          patch(() => dataSource.reopen(threadId))
        ),
      onRetrySync: (threadId) =>
        submit(retrySyncActionKey(threadId), () =>
          patch(() => dataSource.retrySync(threadId))
        ),
      onToggleReaction: ({ commentId, emoji, reacted }) =>
        submit(reactionActionKey(commentId, emoji), () =>
          patch(() =>
            reacted
              ? dataSource.unreact(commentId, emoji)
              : dataSource.react(commentId, emoji)
          )
        ),
      onOpenAttachment: ({ id }) =>
        submit(openAttachmentActionKey(id), async () => {
          openDownloadUrl(await dataSource.attachmentDownloadUrl(id));
        }),
    };
  }, [artifactId, dataSource, identity, store, submit, target]);

  const pendingKeys = useMemo(
    () =>
      pending.flatMap((entry) =>
        entry.startsWith(`${identity}|`)
          ? [entry.slice(identity.length + 1)]
          : []
      ),
    [identity, pending]
  );

  return { writes, pendingKeys };
}

function staleRevisionThreadId(
  error: unknown,
  store: ArtifactCommentsStore,
  commentId: string
): string | null {
  if (
    !(
      error instanceof ApiError && error.code === CommentErrorCode.StaleRevision
    )
  ) {
    return null;
  }
  const thread = store
    .held()
    ?.threads.find((held) =>
      held.comments.some((comment) => comment.id === commentId)
    );
  return thread?.id ?? null;
}

type SentSubmission = {
  submission: string;
  clientId: string;
  heldCommentIds: readonly string[];
};

function heldCommentIds(
  store: ArtifactCommentsStore,
  threadId: string
): readonly string[] {
  return (
    store
      .held()
      ?.threads.find((held) => held.id === threadId)
      ?.comments.map(({ id }) => id) ?? []
  );
}
