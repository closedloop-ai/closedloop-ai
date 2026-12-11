import {
  CommentSyncDirection,
  CommentSyncProvider,
  CommentSyncStatus,
} from "@repo/api/src/types/comment-thread-dto";
import type { Prisma, TransactionClient } from "@repo/database";

export const traceCommentSyncStatesSelect = {
  where: {
    provider: CommentSyncProvider.Desktop,
    direction: CommentSyncDirection.Inbound,
  },
  select: { state: true },
} satisfies Prisma.CommentThread$syncStatesArgs;

export type TraceCommentSyncStateRow = { state: CommentSyncStatus };

export function isTraceCommentSyncAbandoned(
  syncStates: readonly TraceCommentSyncStateRow[]
): boolean {
  return syncStates.some((row) => row.state === CommentSyncStatus.Abandoned);
}

export function traceCommentSyncAbandonedField(
  syncStates: readonly TraceCommentSyncStateRow[]
): { syncAbandoned?: true } {
  return isTraceCommentSyncAbandoned(syncStates) ? { syncAbandoned: true } : {};
}

export async function abandonTraceCommentSync(
  tx: TransactionClient,
  input: { organizationId: string; threadId: string }
): Promise<boolean> {
  const moved = await tx.commentSyncState.updateMany({
    where: {
      threadId: input.threadId,
      provider: CommentSyncProvider.Desktop,
      direction: CommentSyncDirection.Inbound,
      state: { not: CommentSyncStatus.Abandoned },
    },
    data: { state: CommentSyncStatus.Abandoned },
  });
  if (moved.count > 0) {
    return true;
  }
  const created = await tx.commentSyncState.createMany({
    data: {
      organizationId: input.organizationId,
      threadId: input.threadId,
      provider: CommentSyncProvider.Desktop,
      direction: CommentSyncDirection.Inbound,
      state: CommentSyncStatus.Abandoned,
    },
    skipDuplicates: true,
  });
  return created.count > 0;
}

export async function retryTraceCommentSync(
  tx: TransactionClient,
  input: {
    threadId: string;
    syncStates: readonly TraceCommentSyncStateRow[];
  }
): Promise<boolean> {
  if (!isTraceCommentSyncAbandoned(input.syncStates)) {
    return false;
  }
  const repended = await tx.commentSyncState.updateMany({
    where: {
      threadId: input.threadId,
      provider: CommentSyncProvider.Desktop,
      direction: CommentSyncDirection.Inbound,
      state: CommentSyncStatus.Abandoned,
    },
    data: { state: CommentSyncStatus.Pending, attempts: 0 },
  });
  return repended.count > 0;
}

export async function settleTraceCommentSyncOnEdit(
  tx: TransactionClient,
  input: {
    organizationId: string;
    threadId: string;
    syncStates: readonly TraceCommentSyncStateRow[];
  }
): Promise<void> {
  if (!input.syncStates.some((row) => row.state !== CommentSyncStatus.Synced)) {
    return;
  }
  const data = { state: CommentSyncStatus.Synced };
  await tx.commentSyncState.upsert({
    where: {
      threadId_provider_direction: {
        threadId: input.threadId,
        provider: CommentSyncProvider.Desktop,
        direction: CommentSyncDirection.Inbound,
      },
    },
    create: {
      organizationId: input.organizationId,
      threadId: input.threadId,
      provider: CommentSyncProvider.Desktop,
      direction: CommentSyncDirection.Inbound,
      ...data,
    },
    update: data,
    select: { id: true },
  });
}
