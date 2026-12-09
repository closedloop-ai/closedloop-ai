import { staleRebuildSkip } from "../collectors/engine/data-revision.js";
import type { Harness, NormalizedSession } from "../collectors/types.js";
import { runHistoricalBackfill as runHistoricalBackfillFn } from "../enrichment/historical-backfill.js";
import { captureRepoIdentity as captureRepoIdentityFn } from "../enrichment/repo-identity.js";
import { effectiveParsePolicy } from "../parse-policy/effective-parse-policy.js";
import type { ParsePolicy } from "../parse-policy/parse-policy.js";
import {
  type AnalyticsRollupRecomputeResult,
  recomputeAnalyticsRollupsFor,
} from "./analytics-recompute.js";
import { removeUnauthoredBranchPrLinks as removeUnauthoredBranchPrLinksFn } from "./branch-pr-attribution.js";
import { rebuildAgentComponentInvocationsFromStoredRows } from "./component-invocations.js";
import {
  COLLECTION_VIOLATION_SESSION_PREFIX,
  TERMINAL_STATUS_SET,
} from "./db-constants.js";
import { collectionViolationEventId } from "./deterministic-event-id.js";
import { deleteInvocationSyncStateForSessions } from "./invocation-sync-orphan-maintenance.js";
import { propagateAllBranchPrLinks as propagateAllBranchPrLinksFn } from "./pr-link-maintenance.js";
import type { DesktopPrisma } from "./prisma-client.js";
import type { createSqliteTokenUsageStore } from "./read-stores.js";
import { runRebuildSessionTransaction } from "./rebuild-session-tx.js";
import type { SessionIdentityProvider } from "./session-owner-identity.js";
import { canReplaceSessionProjection } from "./session-projection-replaceability.js";
import type { SqliteAgentDatabase } from "./sqlite-contract.js";
import {
  createStoreHealthMethods,
  type StoreHealthMethods,
} from "./store-health-methods.js";
import { normalizeStoredTimestampFormats as normalizeStoredTimestampFormatsFn } from "./timestamp-format-maintenance.js";
import { clearSessionAttributionEvidence } from "./write-core-import-phases-operation-claims.js";
import { WriteQueueClass } from "./write-queue.js";

export type SqliteMaintenanceFacadeDeps = {
  prisma: DesktopPrisma;
  log: (message: string) => void;
  nowFn: () => string;
  detectBillingMode: (harness: string, model?: string | null) => string;
  getUserIdentity?: SessionIdentityProvider;
  supportsRowDigest: () => Promise<boolean>;
  tokenUsage: ReturnType<typeof createSqliteTokenUsageStore>;
};

export function createMaintenanceFacade(
  deps: SqliteMaintenanceFacadeDeps
): Pick<
  SqliteAgentDatabase,
  | "captureRepoIdentity"
  | "claimProjectionCandidate"
  | "deleteSessionRow"
  | "listExistingSessionIds"
  | "listStaleRevisionSessions"
  | "now"
  | "normalizeStoredTimestampFormats"
  | "propagateAllBranchPrLinks"
  | "rebuildComponentInvocationsFromStoredRows"
  | "rebuildSessionFromParse"
  | "recomputeAnalyticsRollups"
  | "recordCollectionModeViolation"
  | "releaseProjectionCandidate"
  | "removeUnauthoredBranchPrLinks"
  | "runHistoricalBackfill"
> &
  StoreHealthMethods {
  const {
    prisma,
    log,
    nowFn,
    detectBillingMode,
    getUserIdentity,
    supportsRowDigest,
    tokenUsage,
  } = deps;
  return {
    async recordCollectionModeViolation(
      harness: string,
      externalSessionId: string
    ): Promise<void> {
      if (!(harness && externalSessionId)) {
        return;
      }
      try {
        const diagnosticSessionId = `${COLLECTION_VIOLATION_SESSION_PREFIX}${harness}:${externalSessionId}`;
        await prisma.write((client) =>
          client.$executeRawUnsafe(
            "INSERT INTO events (id, session_id, agent_id, event_type, tool_name, summary, data, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (id) DO NOTHING",
            collectionViolationEventId(harness, externalSessionId),
            diagnosticSessionId,
            null,
            "mutual_exclusivity_violation",
            null,
            harness,
            JSON.stringify({ harness, externalSessionId }),
            nowFn()
          )
        );
      } catch (error) {
        log(
          `recordCollectionModeViolation failed (harness=${harness}): ${error instanceof Error ? error.message : String(error)}`
        );
      }
    },
    async listExistingSessionIds(): Promise<Set<string>> {
      const rows = await prisma.read((reader) =>
        reader.session.findMany({ select: { id: true } })
      );
      return new Set(rows.map((row) => row.id));
    },
    async listStaleRevisionSessions(currentRevision: number): Promise<
      Array<{
        id: string;
        harness: string | null;
        status: string;
        lastActivityAt: string;
        dataRevision: number;
      }>
    > {
      return await prisma.read((reader) =>
        reader.session.findMany({
          where: { dataRevision: { not: currentRevision } },
          select: {
            id: true,
            harness: true,
            status: true,
            lastActivityAt: true,
            // ISS-14772: tells a row parked at the maintenance sentinel apart.
            dataRevision: true,
          },
        })
      );
    },
    now: nowFn,
    async claimProjectionCandidate(
      sessionId: string,
      revision: string
    ): Promise<void> {
      if (!(sessionId && revision)) {
        return;
      }
      await prisma.write(
        (client) =>
          client.$executeRawUnsafe(
            "UPDATE sessions SET projection_candidate_revision = $1 WHERE id = $2",
            revision,
            sessionId
          ),
        undefined,
        { class: WriteQueueClass.Bulk }
      );
    },
    async releaseProjectionCandidate(sessionId: string): Promise<void> {
      if (!sessionId) {
        return;
      }
      await prisma.write(
        (client) =>
          client.$executeRawUnsafe(
            "UPDATE sessions SET projection_candidate_revision = NULL WHERE id = $1",
            sessionId
          ),
        undefined,
        { class: WriteQueueClass.Bulk }
      );
    },
    async rebuildSessionFromParse(
      session: NormalizedSession,
      harness: Harness,
      projectionRevision?: string | null,
      parsePolicy: ParsePolicy = effectiveParsePolicy()
    ): Promise<{
      rebuilt: boolean;
      activeRace: boolean;
      needsResync?: boolean;
    }> {
      if (!canReplaceSessionProjection(session)) {
        return { rebuilt: false, activeRace: false };
      }
      const hasRowDigest = await supportsRowDigest();
      try {
        return await prisma.write(
          (client) =>
            client.$transaction((tx) =>
              runRebuildSessionTransaction(tx, {
                session,
                harness,
                parsePolicy,
                hasRowDigest,
                tokenUsage,
                detectBillingMode,
                getUserIdentity,
                log,
                now: nowFn,
                projectionRevision,
              })
            ),
          undefined,
          { class: WriteQueueClass.Bulk }
        );
      } catch (error) {
        log(
          `sqlite rebuildSessionFromParse failed for ${session.sessionId}: ${error instanceof Error ? error.message : String(error)}`
        );
        return { rebuilt: false, activeRace: false };
      }
    },
    async rebuildComponentInvocationsFromStoredRows(
      sessionId: string,
      currentRevision: number,
      parsePolicy: ParsePolicy = effectiveParsePolicy()
    ): Promise<{
      rebuilt: boolean;
      activeRace: boolean;
      needsResync?: boolean;
    }> {
      if (!sessionId) {
        return { rebuilt: false, activeRace: false };
      }
      try {
        return await prisma.write((client) =>
          client.$transaction(async (tx) => {
            const current = await tx.session.findUnique({
              where: { id: sessionId },
              select: {
                status: true,
                dataRevision: true,
                lastActivityAt: true,
              },
            });
            const skip = staleRebuildSkip(
              current,
              currentRevision,
              new Date(nowFn())
            );
            if (skip) {
              return skip;
            }
            const result = await rebuildAgentComponentInvocationsFromStoredRows(
              tx,
              sessionId,
              currentRevision,
              nowFn(),
              log
            );
            const cleared = parsePolicy.attributionEvidence
              ? false
              : await clearSessionAttributionEvidence(tx, sessionId, nowFn());
            return {
              rebuilt: true,
              activeRace: false,
              needsResync: result.invocationSetChanged || cleared,
            };
          })
        );
      } catch (error) {
        log(
          `sqlite rebuildComponentInvocationsFromStoredRows failed for ${sessionId}: ${error instanceof Error ? error.message : String(error)}`
        );
        return { rebuilt: false, activeRace: false };
      }
    },
    async deleteSessionRow(sessionId: string): Promise<boolean> {
      return await prisma.write((client) =>
        client.$transaction(async (tx) => {
          const current = await tx.session.findUnique({
            where: { id: sessionId },
            select: { status: true },
          });
          if (current && !TERMINAL_STATUS_SET.has(current.status)) {
            return false;
          }
          await tx.event.deleteMany({ where: { sessionId } });
          await tx.$executeRawUnsafe(
            "DELETE FROM token_events WHERE session_id = $1",
            sessionId
          );
          await tx.sessionActivitySegment.deleteMany({ where: { sessionId } });
          await tx.sessionTurnBucket.deleteMany({ where: { sessionId } });
          await tx.tokenUsage.deleteMany({ where: { sessionId } });
          await tx.codexTraceSpan.deleteMany({ where: { sessionId } });
          await tx.claudeCodeCostEvent.deleteMany({ where: { sessionId } });
          await tx.claudeCodePermissionEvent.deleteMany({
            where: { sessionId },
          });
          await tx.claudeCodeApiRequest.deleteMany({ where: { sessionId } });
          await tx.claudeCodeErrorEvent.deleteMany({ where: { sessionId } });
          await tx.claudeCodePermissionModeChange.deleteMany({
            where: { sessionId },
          });
          await tx.claudeCodeMcpServerConnection.deleteMany({
            where: { sessionId },
          });
          await tx.claudeCodeAuthEvent.deleteMany({ where: { sessionId } });
          await tx.claudeCodePluginEvent.deleteMany({ where: { sessionId } });
          await tx.claudeCodeLinesOfCode.deleteMany({ where: { sessionId } });
          await tx.claudeCodeSessionStart.deleteMany({ where: { sessionId } });
          await tx.claudeCodeToolResult.deleteMany({ where: { sessionId } });
          await tx.claudeCodeActiveTime.deleteMany({ where: { sessionId } });
          await tx.claudeCodeSessionIdentity.deleteMany({
            where: { sessionId },
          });
          await tx.claudeCodeLlmRequest.deleteMany({ where: { sessionId } });
          await tx.sessionArtifactLink.deleteMany({ where: { sessionId } });
          await tx.artifactLinkBackfillSeen.deleteMany({
            where: { sessionId },
          });
          await tx.activitySegmentBackfillSeen.deleteMany({
            where: { sessionId },
          });
          await tx.sessionAnalytics.deleteMany({ where: { sessionId } });
          await tx.agentComponentSessionUsage.deleteMany({
            where: { sessionId },
          });
          await tx.sessionActivityMetrics.deleteMany({ where: { sessionId } });
          await deleteInvocationSyncStateForSessions(tx, [sessionId]);
          const removed = await tx.session.deleteMany({
            where: { id: sessionId },
          });
          return removed.count > 0;
        })
      );
    },
    recomputeAnalyticsRollups(
      sessionIds: string[]
    ): Promise<AnalyticsRollupRecomputeResult> {
      return recomputeAnalyticsRollupsFor(prisma, sessionIds, nowFn, log);
    },
    async captureRepoIdentity(gitPath: string, cwd: string) {
      const now = nowFn();
      try {
        const result = await captureRepoIdentityFn(gitPath, cwd, prisma, now);
        return { repoFullName: result.repoFullName };
      } catch (error) {
        log(
          `captureRepoIdentity failed for ${cwd}: ${error instanceof Error ? error.message : String(error)}`
        );
        return { repoFullName: null };
      }
    },
    async runHistoricalBackfill(gitPath: string, batchSize: number) {
      const now = nowFn();
      try {
        return await runHistoricalBackfillFn(gitPath, prisma, batchSize, now);
      } catch (error) {
        log(
          `historical backfill failed: ${error instanceof Error ? error.message : String(error)}`
        );
        return 0;
      }
    },
    propagateAllBranchPrLinks(): Promise<number> {
      return propagateAllBranchPrLinksFn(prisma, log);
    },
    removeUnauthoredBranchPrLinks(): Promise<number> {
      return removeUnauthoredBranchPrLinksFn(prisma, log);
    },
    async normalizeStoredTimestampFormats(): Promise<number> {
      const { rewritten, healedSessionIds } =
        await normalizeStoredTimestampFormatsFn(prisma, log, nowFn);
      await recomputeAnalyticsRollupsFor(
        prisma,
        healedSessionIds,
        nowFn,
        log
      ).catch((e: unknown) => {
        log(
          `normalizeStoredTimestampFormats analytics recompute failed: ${e instanceof Error ? e.message : String(e)}`
        );
      });
      return rewritten;
    },
    ...createStoreHealthMethods(prisma),
  };
}
