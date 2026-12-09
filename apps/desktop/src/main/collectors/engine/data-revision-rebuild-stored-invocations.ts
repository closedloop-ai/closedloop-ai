import type { ParsePolicy } from "../../parse-policy/parse-policy.js";
import { dataRevisionFor } from "./data-revision.js";
import type { DataRevisionRebuildDatabase } from "./data-revision-rebuild.js";
import type { DataRevisionRebuildSummary } from "./data-revision-rebuild-summary.js";

export async function rebuildStoredComponentInvocations(
  sessionIds: string[],
  parsePolicy: ParsePolicy,
  db: DataRevisionRebuildDatabase,
  summary: DataRevisionRebuildSummary,
  log: (message: string) => void,
  pauseAfterWrite: () => Promise<void>,
  shouldContinue: () => boolean
): Promise<void> {
  if (sessionIds.length === 0) {
    return;
  }
  const rebuild = db.rebuildComponentInvocationsFromStoredRows;
  if (!rebuild) {
    summary.errors += sessionIds.length;
    log(
      "data-revision rebuild: stored invocation reconstruction bridge unavailable"
    );
    return;
  }
  for (const sessionId of sessionIds) {
    if (!shouldContinue() || summary.storageReset) {
      return;
    }
    await applyStoredComponentInvocationRebuild(
      sessionId,
      parsePolicy,
      rebuild,
      summary,
      log
    );
    await pauseAfterWrite();
  }
}

async function applyStoredComponentInvocationRebuild(
  sessionId: string,
  parsePolicy: ParsePolicy,
  rebuild: NonNullable<
    DataRevisionRebuildDatabase["rebuildComponentInvocationsFromStoredRows"]
  >,
  summary: DataRevisionRebuildSummary,
  log: (message: string) => void
): Promise<void> {
  try {
    const result = await rebuild(
      sessionId,
      dataRevisionFor(parsePolicy),
      parsePolicy
    );
    if (result.storageReset) {
      summary.storageReset = true;
    } else if (result.rebuilt) {
      summary.rebuilt++;
      if (result.needsResync) {
        summary.changedSessionIds.push(sessionId);
      }
    } else if (result.activeRace) {
      summary.raceSkipped++;
    } else {
      summary.errors++;
    }
  } catch (error) {
    summary.errors++;
    log(
      `data-revision rebuild: stored invocation reconstruction failed for ${sessionId}: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}
