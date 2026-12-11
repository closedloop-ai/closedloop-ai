import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { OPERATION_EVIDENCE_EXTRACTOR_VERSION } from "@repo/api/src/types/operation-claims";
import { withDb } from "@repo/database";
import { ATTRIBUTION_POLICY_VERSION } from "@repo/lib/attribution/classify-operation";
import { log } from "@repo/observability/log";
import { z } from "zod";
import { isAttributionEvidenceEnabledForOrganization } from "@/lib/attribution-evidence-policy-feature";
import { IndexKeyOrigin } from "@/lib/index-key-lookup";
import { acquireSessionAdvisoryLocks } from "../advisory-locks";
import {
  enqueueAllocationInvalidationsOnce,
  recordSessionAllocationInvalidation,
  withSessionAllocationInvalidation,
} from "./allocation-invalidation-sink";
import {
  backfillSessionEvidence,
  type SessionBackfillResult,
} from "./backfill-session-evidence";
import { deriveImplementationEvidence } from "./derive-implementation-evidence";
import { recomputeRecordedAllocationInvalidations } from "./invalidate-session-allocations";
import { replayRetainedCreationClaims } from "./replay-retained-creation-claims";
import { readRetainedCreationClaims } from "./retained-creation-claims";
import {
  applySessionEvidenceLinks,
  syncSessionEvidenceLinks,
} from "./session-evidence-links";

export const AttributionBackfillStatus = {
  Running: "running",
  Completed: "completed",
} as const;
export type AttributionBackfillStatus =
  (typeof AttributionBackfillStatus)[keyof typeof AttributionBackfillStatus];

export type AttributionBackfillCounts = {
  sessionsScanned: number;
  sessionsChanged: number;
  noRetainedProof: number;
  bound: number;
  corroborated: number;
  reclassified: number;
  finalized: number;
  failed: number;
};

const SESSION_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 120_000 };

const EMPTY_COUNTS: AttributionBackfillCounts = {
  sessionsScanned: 0,
  sessionsChanged: 0,
  noRetainedProof: 0,
  bound: 0,
  corroborated: 0,
  reclassified: 0,
  finalized: 0,
  failed: 0,
};

const countsSchema = z.object({
  sessionsScanned: z.number().int().nonnegative(),
  sessionsChanged: z.number().int().nonnegative(),
  noRetainedProof: z.number().int().nonnegative(),
  bound: z.number().int().nonnegative(),
  corroborated: z.number().int().nonnegative(),
  reclassified: z.number().int().nonnegative(),
  finalized: z.number().int().nonnegative().default(0),
  failed: z.number().int().nonnegative().default(0),
});

export type AttributionBackfillOutcome = {
  runId: string;
  status: AttributionBackfillStatus;
  counts: AttributionBackfillCounts;
};

export async function runAttributionBackfill(
  options: {
    pageSize?: number;
    maxPages?: number;
    organizationId?: string;
    now?: Date;
    deferAllocationRecompute?: boolean;
  } = {}
): Promise<AttributionBackfillOutcome> {
  const pageSize = Math.max(1, options.pageSize ?? 200);
  const run = await openRun(options.organizationId ?? null);
  let cursor = run.cursor;
  let counts = { ...run.counts };
  for (
    let page = 0;
    options.maxPages === undefined || page < options.maxPages;
    page += 1
  ) {
    const sessions = await withDb((db) =>
      db.artifact.findMany({
        where: {
          type: ArtifactType.Session,
          ...(options.organizationId
            ? { organizationId: options.organizationId }
            : {}),
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        orderBy: { id: "asc" },
        take: pageSize,
        select: { id: true, organizationId: true },
      })
    );
    if (sessions.length === 0) {
      await saveRun(
        run.id,
        cursor,
        counts,
        AttributionBackfillStatus.Completed
      );
      return {
        runId: run.id,
        status: AttributionBackfillStatus.Completed,
        counts,
      };
    }
    await withSessionAllocationInvalidation(async () => {
      const unsettled = await deriveImplementationForPage(sessions);
      for (const [organizationId, sessionIds] of unsettled) {
        await recordSessionAllocationInvalidation({
          organizationId,
          sessionIds,
          implementationPendingSessionIds: sessionIds,
        });
      }
      for (const session of sessions) {
        counts = await backfillOne(
          run.id,
          session,
          counts,
          options.now ?? new Date()
        );
        cursor = session.id;
      }
      if (!options.deferAllocationRecompute) {
        await recomputeRecordedAllocationInvalidations();
      }
    });
  }
  return { runId: run.id, status: AttributionBackfillStatus.Running, counts };
}

export async function backfillArchivedCreations(
  organizationId: string,
  agentSessionId: string
) {
  if (!(await isAttributionEvidenceEnabledForOrganization(organizationId))) {
    throw new Error(
      `attribution-evidence-policy is off for organization ${organizationId}; turn its ring on first`
    );
  }
  const session = await withDb((db) =>
    db.sessionDetail.findFirstOrThrow({
      where: { artifactId: agentSessionId, artifact: { organizationId } },
      select: { artifactId: true, externalSessionId: true, harness: true },
    })
  );
  const claims = await readRetainedCreationClaims(organizationId, session);
  return await withSessionAllocationInvalidation(() =>
    withDb.tx(
      (tx) =>
        enqueueAllocationInvalidationsOnce(async () => {
          await acquireSessionAdvisoryLocks(
            tx,
            session.externalSessionId,
            IndexKeyOrigin.Stored
          );
          const { recovered, affectedSessionIds } =
            await replayRetainedCreationClaims(
              tx,
              { organizationId, agentSessionId },
              claims
            );
          await recordSessionAllocationInvalidation({
            organizationId,
            sessionIds: affectedSessionIds,
          });
          for (const id of affectedSessionIds.sort()) {
            await applySessionEvidenceLinks(tx, {
              organizationId,
              agentSessionId: id,
            });
          }
          return { archivedCreateClaims: claims.length, recovered };
        }),
      SESSION_TRANSACTION_OPTIONS
    )
  );
}

async function openRun(organizationId: string | null): Promise<{
  id: string;
  cursor: string | null;
  counts: AttributionBackfillCounts;
}> {
  const versions = {
    policyVersion: ATTRIBUTION_POLICY_VERSION,
    extractorVersion: OPERATION_EVIDENCE_EXTRACTOR_VERSION,
    organizationId,
  };
  const existing = await withDb((db) =>
    db.attributionBackfillRun.findFirst({
      where: { ...versions, status: AttributionBackfillStatus.Running },
      orderBy: { startedAt: "desc" },
      select: { id: true, cursor: true, counts: true },
    })
  );
  if (existing) {
    const counts = countsSchema.safeParse(existing.counts);
    return {
      id: existing.id,
      cursor: existing.cursor,
      counts: counts.success ? counts.data : { ...EMPTY_COUNTS },
    };
  }
  const created = await withDb((db) =>
    db.attributionBackfillRun.create({
      data: {
        ...versions,
        status: AttributionBackfillStatus.Running,
        counts: EMPTY_COUNTS,
      },
      select: { id: true },
    })
  );
  return { id: created.id, cursor: null, counts: { ...EMPTY_COUNTS } };
}

async function saveRun(
  runId: string,
  cursor: string | null,
  counts: AttributionBackfillCounts,
  status: AttributionBackfillStatus
): Promise<void> {
  await withDb((db) =>
    db.attributionBackfillRun.update({
      where: { id: runId },
      data: {
        cursor,
        counts,
        status,
        ...(status === AttributionBackfillStatus.Completed
          ? { finishedAt: new Date() }
          : {}),
      },
      select: { id: true },
    })
  );
}

async function backfillOne(
  runId: string,
  session: { id: string; organizationId: string },
  counts: AttributionBackfillCounts,
  now: Date
): Promise<AttributionBackfillCounts> {
  const scanned = { ...counts, sessionsScanned: counts.sessionsScanned + 1 };
  try {
    const { next, changed } = await withDb.tx(
      (tx) =>
        enqueueAllocationInvalidationsOnce(async () => {
          const result = await backfillSessionEvidence(
            tx,
            {
              organizationId: session.organizationId,
              agentSessionId: session.id,
            },
            now
          );
          const next = withSessionResult(scanned, result);
          await tx.attributionBackfillRun.update({
            where: { id: runId },
            data: { cursor: session.id, counts: next },
            select: { id: true },
          });
          return { next, changed: result.bindingChangedSessionIds };
        }),
      SESSION_TRANSACTION_OPTIONS
    );
    await syncSessionEvidenceLinks(session.organizationId, [
      session.id,
      ...changed,
    ]);
    return next;
  } catch (error) {
    log.warn("attribution backfill failed for a session; continuing", {
      organizationId: session.organizationId,
      agentSessionId: session.id,
      error: error instanceof Error ? error.message : String(error),
    });
    const next = { ...scanned, failed: scanned.failed + 1 };
    await saveRun(runId, session.id, next, AttributionBackfillStatus.Running);
    return next;
  }
}

function withSessionResult(
  counts: AttributionBackfillCounts,
  result: SessionBackfillResult
): AttributionBackfillCounts {
  const changes =
    result.bound + result.corroborated + result.reclassified + result.finalized;
  return {
    ...counts,
    sessionsChanged: counts.sessionsChanged + (changes > 0 ? 1 : 0),
    noRetainedProof: counts.noRetainedProof + (result.noRetainedProof ? 1 : 0),
    bound: counts.bound + result.bound,
    corroborated: counts.corroborated + result.corroborated,
    reclassified: counts.reclassified + result.reclassified,
    finalized: counts.finalized + result.finalized,
  };
}

async function deriveImplementationForPage(
  sessions: readonly { id: string; organizationId: string }[]
): Promise<Map<string, string[]>> {
  const unsettled = new Map<string, string[]>();
  const byOrganization = new Map<string, string[]>();
  for (const session of sessions) {
    const ids = byOrganization.get(session.organizationId) ?? [];
    ids.push(session.id);
    byOrganization.set(session.organizationId, ids);
  }
  for (const [organizationId, sessionIds] of byOrganization) {
    try {
      await withDb.tx(async (tx) => {
        const links = await tx.artifactLink.findMany({
          where: {
            organizationId,
            sourceId: { in: sessionIds },
            linkType: LinkType.RelatesTo,
            target: { organizationId, type: ArtifactType.Branch },
          },
          distinct: ["targetId"],
          select: { targetId: true },
        });
        await deriveImplementationEvidence(tx, {
          organizationId,
          branchIds: links.map((link) => link.targetId),
        });
      }, SESSION_TRANSACTION_OPTIONS);
    } catch (error) {
      log.warn("attribution backfill implementation derivation failed", {
        level: "warn",
        status: "warn",
        organizationId,
        sessionCount: sessionIds.length,
        error: error instanceof Error ? error.message : String(error),
      });
      unsettled.set(organizationId, sessionIds);
    }
  }
  return unsettled;
}
