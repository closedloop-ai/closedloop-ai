import type { NormalizedSession } from "../types.js";

export type FoldedChildPruneResult = {
  deletedIds: string[];
  refusedIds: string[];
  errors: number;
};

export type FoldedChildPruneInput = {
  harness: string;
  sessions: readonly NormalizedSession[];
  pending: Set<string>;
  deleteSessionRow: (sessionId: string) => Promise<boolean>;
  log: (message: string) => void;
  pauseAfterWrite: () => Promise<void>;
  shouldContinue: () => boolean;
};

export function foldedChildSessionIdsFromParse(
  sessions: readonly NormalizedSession[]
): Set<string> {
  const topLevelIds = new Set(sessions.map((session) => session.sessionId));
  const foldedChildIds = new Set<string>();
  for (const session of sessions) {
    for (const subagent of session.subagents ?? []) {
      const childSessionId = subagent.childSessionId;
      if (childSessionId && !topLevelIds.has(childSessionId)) {
        foldedChildIds.add(childSessionId);
      }
    }
  }
  return foldedChildIds;
}

export async function pruneFoldedChildRows(
  input: FoldedChildPruneInput
): Promise<FoldedChildPruneResult> {
  const {
    harness,
    sessions,
    pending,
    deleteSessionRow,
    log,
    pauseAfterWrite,
    shouldContinue,
  } = input;
  const result: FoldedChildPruneResult = {
    deletedIds: [],
    refusedIds: [],
    errors: 0,
  };
  for (const childSessionId of foldedChildSessionIdsFromParse(sessions)) {
    if (!pending.has(childSessionId)) {
      continue;
    }
    if (!shouldContinue()) {
      return result;
    }
    let deleted: boolean;
    try {
      deleted = await deleteSessionRow(childSessionId);
    } catch (error) {
      result.errors++;
      log(
        `data-revision rebuild [${harness}]: folded-child cleanup failed for ${childSessionId}: ${error instanceof Error ? error.message : String(error)}`
      );
      continue;
    }
    if (!deleted) {
      result.refusedIds.push(childSessionId);
      log(
        `data-revision rebuild [${harness}]: store refused to delete pre-fold subagent row ${childSessionId} (non-terminal); its duplicate top-level row stays and the stale revision remains its retry marker`
      );
      continue;
    }
    result.deletedIds.push(childSessionId);
    pending.delete(childSessionId);
    await pauseAfterWrite();
    log(
      `data-revision rebuild [${harness}]: deleted pre-fold subagent row ${childSessionId} (the current parser folds it into its root)`
    );
  }
  return result;
}
