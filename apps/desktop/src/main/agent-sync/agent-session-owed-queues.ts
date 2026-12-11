export function collectOwedIds(
  incrementalQueue: readonly string[],
  backfillQueue: readonly string[],
  pendingChunkSessionId: string | null
): string[] {
  const owed = [...incrementalQueue, ...backfillQueue];
  if (pendingChunkSessionId !== null) {
    owed.push(pendingChunkSessionId);
  }
  return owed;
}

export function dequeueOwedIds(
  queue: readonly string[],
  queuedIds: Set<string>,
  queuedUpdatedAtById: Map<string, string>,
  ids: readonly string[]
): string[] {
  const removeIds = new Set(ids);
  for (const id of removeIds) {
    queuedIds.delete(id);
    queuedUpdatedAtById.delete(id);
  }
  return queue.filter((id) => !removeIds.has(id));
}
