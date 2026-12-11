import {
  type ActivitySegmentRecord,
  activitySegmentId,
} from "../collectors/parsing/activity-segment-classifier.js";
import { CodexOtelTokenUsageSource } from "../otel/codex-otel-contract.js";
import type { Prisma } from "./generated/client.js";
import type { ImportSessionContext } from "./import-session-context.js";
import { backfillSessionModel } from "./session-model-backfill.js";
import { persistImportedTokenCosts } from "./token-cost-writes.js";
import { replaceTokenEvents } from "./token-event-contract.js";

export async function importPhaseTokenUsage(
  tx: Prisma.TransactionClient,
  ctx: ImportSessionContext
): Promise<void> {
  const { session, now, tokenUsage, earliestTokenTs, tokenSeries } = ctx;
  const parsedModels = Object.entries(session.tokensByModel ?? {});
  if (parsedModels.length > 0) {
    await tx.$executeRawUnsafe(
      "DELETE FROM token_usage WHERE session_id = $1 AND usage_source = $2",
      session.sessionId,
      CodexOtelTokenUsageSource.JsonlParser
    );
    for (const [model, counts] of parsedModels) {
      await tokenUsage.replace(
        session.sessionId,
        model,
        counts,
        now,
        tx,
        earliestTokenTs ?? undefined
      );
    }
  }
  await backfillSessionModel(tx, session, tokenSeries, now);
}

export async function importPhaseTokenEventsAndCosts(
  tx: Prisma.TransactionClient,
  ctx: ImportSessionContext
): Promise<void> {
  const { session, harness, now, earliestTokenTs, tokenEventsRecords } = ctx;
  if (tokenEventsRecords.length === 0) {
    return;
  }
  const persistedTokenEvents = await replaceTokenEvents(
    tx,
    session.sessionId,
    tokenEventsRecords,
    ctx.parsePolicy.attributionEvidence
  );
  await persistImportedTokenCosts(tx, {
    sessionId: session.sessionId,
    harness,
    tokenUsageObservedAt: earliestTokenTs ?? session.startedAt ?? now,
    tokenEvents: persistedTokenEvents,
    tokenEventObservedAtFallback: session.startedAt ?? now,
  });
}

export async function persistActivitySegments(
  tx: Prisma.TransactionClient,
  sessionId: string,
  segments: ActivitySegmentRecord[],
  now: string
): Promise<number> {
  await tx.sessionActivitySegment.deleteMany({ where: { sessionId } });
  if (segments.length === 0) {
    return 0;
  }
  await tx.sessionActivitySegment.createMany({
    data: segments.map((seg) => ({
      id: activitySegmentId(sessionId, seg.startMs, seg.version),
      sessionId,
      phase: seg.phase,
      startMs: BigInt(seg.startMs),
      endMs: BigInt(seg.endMs),
      confidence: seg.confidence,
      evidenceLayers: seg.evidenceLayers,
      version: seg.version,
      workItemRef: seg.workItemRef ?? null,
      subagentId: seg.subagentId ?? null,
      observedAt: now,
    })),
  });
  return segments.length;
}

export async function importPhaseActivitySegments(
  tx: Prisma.TransactionClient,
  ctx: ImportSessionContext
): Promise<void> {
  const { session, now, activitySegments } = ctx;
  await persistActivitySegments(tx, session.sessionId, activitySegments, now);
}
