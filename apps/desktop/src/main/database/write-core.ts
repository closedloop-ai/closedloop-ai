import {
  DATA_REVISION_IMPORT_PENDING,
  dataRevisionFor,
} from "../collectors/engine/data-revision.js";
import type { Harness, NormalizedSession } from "../collectors/types.js";
import type {
  Importer,
  ImportResult,
} from "../dashboard/agent-dashboard-db-types.js";
import { effectiveParsePolicy } from "../parse-policy/effective-parse-policy.js";
import type { ParsePolicy } from "../parse-policy/parse-policy.js";
import type { PullRequestPreservedFields } from "../pull-requests/pr-store.js";
import { rebindSessionTranscriptInvocations } from "./component-invocation-revision-rebind.js";
import { drainOwedRevisionRebinds } from "./component-revision-rebind-owed.js";
import { runOutsideStoreReadCancellation } from "./db-host/store-read-cancellation.js";
import { yieldDbHostLoop } from "./db-host/yield-db-host-loop.js";
import type { Prisma } from "./generated/client.js";
import {
  createImportGroupTimer,
  createImportGroupWriter,
} from "./import-group-telemetry.js";
import {
  ImportFailureLogPrefix,
  importGroupFailedPrefix,
} from "./import-log-messages.js";
import {
  buildImportSessionContext,
  type ImportSessionContext,
  type ImportSessionWriteDeps,
} from "./import-session-context.js";
import { NORMALIZED_PR_LINK_METHOD } from "./pr-link-maintenance.js";
import type { DesktopPrisma } from "./prisma-client.js";
import type { createSqliteTokenUsageStore } from "./read-stores.js";
import { advanceSessionSyncWatermark } from "./session-sync-watermark.js";
import { SESSION_LAST_ACTIVITY_AT_VALUE_SQL } from "./session-timestamp-form.js";
import { findUnsafeImportTokenCount } from "./unsafe-import-token-count.js";
import { importPhaseEvents } from "./write-core-import-phases-events.js";
import {
  importPhaseArtifactLinks,
  importPhaseComponentInvocations,
  importPhasePullRequests,
  importPhaseSegmentWorkItemRefs,
} from "./write-core-import-phases-links.js";
import {
  buildPolicyOperationEvidence,
  importPhaseOperationClaims,
} from "./write-core-import-phases-operation-claims.js";
import {
  importPhaseActivityMetrics,
  importPhaseDerivedRollups,
} from "./write-core-import-phases-rollups.js";
import { importPhaseSessionAndMainAgent } from "./write-core-import-phases-session.js";
import {
  importPhaseActivitySegments,
  importPhaseTokenEventsAndCosts,
  importPhaseTokenUsage,
} from "./write-core-import-phases-usage.js";

export function createSqliteImporter(
  prisma: DesktopPrisma,
  tokenUsage: ReturnType<typeof createSqliteTokenUsageStore>,
  deps: ImportSessionWriteDeps & {
    now: () => string;
    onPostImport?: (cwd: string | null) => void;
    cancelInFlightWrite?: NonNullable<Importer["cancelInFlightWrite"]>;
    hasUndispatchedWrite?: NonNullable<Importer["hasUndispatchedWrite"]>;
  } & ImportGroupYieldDeps
): Importer {
  const cancelInFlightWrite = deps.cancelInFlightWrite;
  const hasUndispatchedWrite = deps.hasUndispatchedWrite;
  const importDeps = {
    ...deps,
    yieldBetweenGroups:
      deps.yieldBetweenGroups ??
      serializeImportGroupTurns(yieldImportGroupBoundary),
  };
  return {
    ...(cancelInFlightWrite
      ? {
          cancelInFlightWrite: (sessionId: string, reason?: Error) =>
            cancelInFlightWrite(sessionId, reason),
        }
      : {}),
    ...(hasUndispatchedWrite
      ? {
          hasUndispatchedWrite: (sessionId: string) =>
            hasUndispatchedWrite(sessionId),
        }
      : {}),
    async importSession(
      session: NormalizedSession,
      harness: Harness,
      parsePolicy: ParsePolicy = effectiveParsePolicy()
    ): Promise<ImportResult> {
      if (
        typeof session.sessionId !== "string" ||
        session.sessionId.length === 0 ||
        !session.startedAt
      ) {
        return { skipped: true, reactivated: false };
      }
      const now = deps.now();
      try {
        const result = await importSessionIsolated(
          prisma,
          tokenUsage,
          importDeps,
          session,
          harness,
          now,
          parsePolicy
        );
        if (!result.skipped && deps.onPostImport) {
          deps.onPostImport(session.cwd ?? null);
        }
        await drainOwedRevisionRebinds(prisma, now, deps.log).catch(
          (error: unknown) =>
            deps.log(
              `ISS-14281: revision re-bind drain failed: ${error instanceof Error ? error.message : String(error)}`
            )
        );
        return result;
      } catch (error) {
        deps.log(
          `${ImportFailureLogPrefix.ImportSession} ${session.sessionId}: ${error instanceof Error ? error.message : String(error)}`
        );
        return { skipped: true, reactivated: false, failed: true };
      }
    },
  };
}

export async function importSessionWithTx(
  tx: Prisma.TransactionClient,
  tokenUsage: ReturnType<typeof createSqliteTokenUsageStore>,
  deps: ImportSessionWriteDeps,
  session: NormalizedSession,
  harness: Harness,
  now: string,
  parsePolicy: ParsePolicy,
  pullRequestPreserved?: ReadonlyMap<string, PullRequestPreservedFields>
): Promise<ImportResult> {
  const ctx = buildImportSessionContext(
    tokenUsage,
    deps,
    session,
    harness,
    now,
    parsePolicy,
    pullRequestPreserved
  );
  const operationEvidence = await buildPolicyOperationEvidence(ctx);
  const { existed, reactivated, sessionDataChanged, createdAtChanged } =
    await importPhaseSessionAndMainAgent(tx, ctx);
  const { inserted } = await importPhaseEvents(tx, ctx);
  await importPhaseTokenUsage(tx, ctx);
  await importPhaseTokenEventsAndCosts(tx, ctx);
  await importPhaseActivitySegments(tx, ctx);
  const { capturedArtifactLinks } = await importPhaseArtifactLinks(tx, ctx);
  const { claimsChanged } = await importPhaseOperationClaims(
    tx,
    session.sessionId,
    operationEvidence,
    now
  );
  if (claimsChanged && !sessionDataChanged) {
    await advanceSessionSyncWatermark(tx, session.sessionId, now);
  }
  const { capturedPullRequests } = await importPhasePullRequests(tx, ctx);
  await importPhaseSegmentWorkItemRefs(tx, ctx);
  await importPhaseComponentInvocations(tx, ctx);
  await importPhaseDerivedRollups(tx, ctx, recomputeSessionLastActivityAt);
  await importPhaseActivityMetrics(tx, ctx);
  return {
    skipped:
      existed &&
      inserted === 0 &&
      capturedPullRequests === 0 &&
      capturedArtifactLinks === 0 &&
      !claimsChanged &&
      !reactivated,
    reactivated,
    sessionDataChanged,
    createdAtChanged,
  };
}

async function importSessionIsolated(
  prisma: DesktopPrisma,
  tokenUsage: ReturnType<typeof createSqliteTokenUsageStore>,
  deps: ImportSessionWriteDeps & Required<ImportGroupYieldDeps>,
  session: NormalizedSession,
  harness: Harness,
  now: string,
  parsePolicy: ParsePolicy
): Promise<ImportResult> {
  const ctx = buildImportSessionContext(
    tokenUsage,
    deps,
    session,
    harness,
    now,
    parsePolicy
  );

  const unsafeTokenCount = findUnsafeImportTokenCount(ctx);
  if (unsafeTokenCount) {
    deps.log(
      `sqlite import: skipping ${session.sessionId} — unsafe token count (${unsafeTokenCount.message}); nothing written`
    );
    return { skipped: true, reactivated: false };
  }

  const writeToken = session.sessionId;
  const operationEvidence = await buildPolicyOperationEvidence(ctx).catch(
    (error: unknown) => {
      const failure = error instanceof Error ? error : new Error(String(error));
      deps.log(
        `sqlite import: operation claims extraction failed for ${session.sessionId}: ${failure.message}`
      );
      return failure;
    }
  );

  const groupTimer = createImportGroupTimer(deps.log);
  const timedGroupWrite = createImportGroupWriter({
    timer: groupTimer,
    prisma,
    writeToken,
    ctx,
  });

  const { yieldBetweenGroups } = deps;

  let gate: {
    existed: boolean;
    reactivated: boolean;
    sessionDataChanged: boolean;
    revisionStamped: boolean;
  };
  await yieldBetweenGroups();
  try {
    gate = await timedGroupWrite("session_main_agent", (tx, gateCtx) =>
      importPhaseSessionAndMainAgent(tx, gateCtx, DATA_REVISION_IMPORT_PENDING)
    );
  } catch (error) {
    groupTimer.report(session.sessionId);
    deps.log(
      `${ImportFailureLogPrefix.SessionMainAgent} ${session.sessionId}: ${error instanceof Error ? error.message : String(error)}`
    );
    return { skipped: true, reactivated: false, failed: true };
  }

  const failedGroups: string[] = [];
  const runGroup = async <T>(
    label: string,
    group: (
      tx: Prisma.TransactionClient,
      ctx: ImportSessionContext
    ) => Promise<T>
  ): Promise<T | null> => {
    if (groupTimer.evicted()) {
      return null;
    }
    await yieldBetweenGroups();
    try {
      return await timedGroupWrite(label, group);
    } catch (error) {
      deps.log(
        `${importGroupFailedPrefix(label)} ${session.sessionId}: ${error instanceof Error ? error.message : String(error)}`
      );
      failedGroups.push(label);
      return null;
    }
  };

  const advanceWatermarkIfOwed = async (
    tx: Prisma.TransactionClient,
    changed: boolean
  ): Promise<void> => {
    if (changed && !gate.sessionDataChanged) {
      await advanceSessionSyncWatermark(tx, session.sessionId, now);
    }
  };

  const hasRowDigest = (await deps.supportsRowDigest?.()) ?? false;
  const eventsResult = await runGroup("events", async (tx, eventsCtx) => {
    const result = await importPhaseEvents(tx, eventsCtx, { hasRowDigest });
    await advanceWatermarkIfOwed(tx, result.eventsChanged === true);
    return result;
  });
  await runGroup("token_usage", importPhaseTokenUsage);
  await runGroup("token_events", importPhaseTokenEventsAndCosts);
  await runGroup("activity_segments", importPhaseActivitySegments);

  const artifactLinksResult = await runGroup(
    "artifact_links",
    async (tx, linkCtx) => {
      const inherited = await snapshotSessionArtifactLinks(
        tx,
        session.sessionId
      );
      const result = await importPhaseArtifactLinks(tx, linkCtx);
      const linksChanged = await linkSetChanged(tx, session.sessionId, {
        before: inherited,
        ownedByPullRequestPhase: false,
      });
      const { claimsChanged } =
        operationEvidence instanceof Error
          ? { claimsChanged: false }
          : await importPhaseOperationClaims(
              tx,
              session.sessionId,
              operationEvidence,
              now
            );
      await advanceWatermarkIfOwed(tx, linksChanged || claimsChanged);
      return { ...result, linksChanged, claimsChanged };
    }
  );
  const pullRequestsResult = await runGroup(
    "pull_requests",
    async (tx, prCtx) => {
      const inherited = await snapshotSessionArtifactLinks(
        tx,
        session.sessionId
      );
      const result = await importPhasePullRequests(tx, prCtx);
      const linksChanged = await linkSetChanged(tx, session.sessionId, {
        before: inherited,
        ownedByPullRequestPhase: true,
      });
      await advanceWatermarkIfOwed(tx, linksChanged);
      return { ...result, linksChanged };
    }
  );

  await runGroup("segment_work_item_refs", importPhaseSegmentWorkItemRefs);

  const invocationResult =
    eventsResult === null
      ? null
      : await runGroup("component_invocations", async (tx, invocationCtx) => {
          const result = await importPhaseComponentInvocations(
            tx,
            invocationCtx
          );
          await advanceWatermarkIfOwed(tx, result.invocationSetChanged);
          return result;
        });

  const linksChanged =
    artifactLinksResult?.linksChanged === true ||
    pullRequestsResult?.linksChanged === true;
  const eventsChanged = eventsResult?.eventsChanged === true;
  const claimsChanged = artifactLinksResult?.claimsChanged === true;

  await runGroup("analytics_rollup", (tx, importContext) =>
    importPhaseDerivedRollups(
      tx,
      importContext,
      recomputeSessionLastActivityAt,
      invocationResult !== null
    )
  );

  if (!groupTimer.evicted()) {
    await yieldBetweenGroups();
    try {
      await timedGroupWrite("activity_metrics", importPhaseActivityMetrics);
    } catch (error) {
      deps.log(
        `${ImportFailureLogPrefix.ActivityMetrics} ${session.sessionId}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  let revisionSealed = false;
  if (gate.revisionStamped && !groupTimer.evicted()) {
    const sealed = await runGroup("revision_seal", async (tx) => {
      const promoted = await tx.$executeRawUnsafe(
        "UPDATE sessions SET data_revision = $1 WHERE id = $2 AND data_revision = $3",
        dataRevisionFor(parsePolicy),
        session.sessionId,
        DATA_REVISION_IMPORT_PENDING
      );
      await rebindSessionTranscriptInvocations(tx, session.sessionId, now);
      return promoted;
    });
    revisionSealed = sealed !== null && sealed > 0;
    if (sealed === null) {
      deps.log(
        `${ImportFailureLogPrefix.RevisionSeal} for ${session.sessionId}; row left at pending revision to re-heal on rebuild`
      );
    }
  }

  groupTimer.report(session.sessionId);

  const noOpReimport =
    gate.existed &&
    !gate.sessionDataChanged &&
    !linksChanged &&
    !eventsChanged &&
    !claimsChanged &&
    !gate.reactivated;
  return {
    skipped: noOpReimport,
    reactivated: gate.reactivated,
    incomplete: failedGroups.length > 0 || undefined,
    ...(failedGroups.length > 0 ? { failedGroups } : {}),
    ...(noOpReimport && failedGroups.length === 0 ? { unchanged: true } : {}),
    ...(revisionSealed ? { sealed: true } : {}),
  };
}

export async function recomputeSessionLastActivityAt(
  tx: Prisma.TransactionClient,
  sessionId: string
): Promise<void> {
  await tx.$executeRawUnsafe(
    `UPDATE sessions
       SET last_activity_at = ${SESSION_LAST_ACTIVITY_AT_VALUE_SQL}
     WHERE id = $1`,
    sessionId
  );
}

function snapshotSessionArtifactLinks(
  tx: Prisma.TransactionClient,
  sessionId: string
) {
  return tx.$queryRawUnsafe<SessionArtifactLinkRow[]>(
    "SELECT artifact_id, relation, method FROM session_artifact_links WHERE session_id = $1 ORDER BY artifact_id, relation",
    sessionId
  );
}

async function linkSetChanged(
  tx: Prisma.TransactionClient,
  sessionId: string,
  scope: {
    before: SessionArtifactLinkRow[];
    ownedByPullRequestPhase: boolean;
  }
): Promise<boolean> {
  const after = await snapshotSessionArtifactLinks(tx, sessionId);
  const owned = (rows: SessionArtifactLinkRow[]) =>
    JSON.stringify(
      rows.filter(
        (row) =>
          (row.method === NORMALIZED_PR_LINK_METHOD) ===
          scope.ownedByPullRequestPhase
      )
    );
  return owned(scope.before) !== owned(after);
}

type SessionArtifactLinkRow = {
  artifact_id: string;
  relation: string;
  method: string;
};

type ImportGroupYieldDeps = {
  yieldBetweenGroups?: () => Promise<void>;
};

function yieldImportGroupBoundary(): Promise<void> {
  return runOutsideStoreReadCancellation(yieldDbHostLoop);
}

function serializeImportGroupTurns(
  yieldTurn: () => Promise<void>
): () => Promise<void> {
  let previousTurn: Promise<void> = Promise.resolve();
  return () => {
    const turn = previousTurn.then(yieldTurn);
    previousTurn = turn.catch(() => undefined);
    return turn;
  };
}
