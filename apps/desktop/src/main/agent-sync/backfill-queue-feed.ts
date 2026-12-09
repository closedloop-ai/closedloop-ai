export type BackfillQueueFeedState = {
  backfillQueue: string[];
  backfillQueuedIds: Set<string>;
  incrementalQueuedIds: Set<string>;
  deadLetteredIds: Map<string, number>;
};

export type BackfillQueueFeedContext = BackfillQueueFeedState & {
  hydratedSourceKey: string | null;
  resolveSyncSourceKey(): string | null;
  recoverDeadLetteredId(id: string): void;
  resetDeadLetterRevisitGuard(): void;
  nudgeAfterInject(): void;
};

export function feedIdsIntoBackfillQueue(
  state: BackfillQueueFeedState,
  ids: readonly string[]
): number {
  let enqueued = 0;
  for (const id of ids) {
    if (
      state.backfillQueuedIds.has(id) ||
      state.incrementalQueuedIds.has(id) ||
      state.deadLetteredIds.has(id)
    ) {
      continue;
    }
    state.backfillQueuedIds.add(id);
    state.backfillQueue.push(id);
    enqueued += 1;
  }
  return enqueued;
}

export function injectIdsIntoLiveQueue(
  ctx: BackfillQueueFeedContext,
  ids: readonly string[],
  capturedSourceKey: string | null,
  log: (message: string) => void
): void {
  if (ids.length === 0) {
    return;
  }
  const sourceKey = ctx.resolveSyncSourceKey();
  if (
    capturedSourceKey === null ||
    sourceKey === null ||
    sourceKey !== capturedSourceKey ||
    capturedSourceKey !== ctx.hydratedSourceKey
  ) {
    return;
  }
  for (const id of ids) {
    if (ctx.deadLetteredIds.has(id)) {
      ctx.recoverDeadLetteredId(id);
    }
  }
  const enqueued = feedIdsIntoBackfillQueue(ctx, ids);
  if (enqueued === 0) {
    return;
  }
  ctx.resetDeadLetterRevisitGuard();
  log(`injected ${enqueued} session(s) into the live backfill queue`);
  ctx.nudgeAfterInject();
}
