import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { dataRevisionFor } from "../collectors/engine/data-revision.js";
import { DESKTOP_AGENT_STATUS, TERMINAL_STATUS_SET } from "./db-constants.js";
import { safe } from "./db-helpers.js";
import type { Prisma } from "./generated/client.js";
import type { ImportSessionContext } from "./import-session-context.js";
import {
  importedMainAgentStatus,
  resolveImportedEndsWithError,
  resolveImportedSessionStatus,
} from "./imported-session-status.js";
import { sessionDefinitionWritesText } from "./session-definition-writes.js";
import { buildSessionIdentityInsert } from "./session-owner-identity.js";
import { readSessionSyncWatermarkTarget } from "./session-sync-watermark.js";
import {
  getImportSession,
  upsertImportedMainAgentSpine,
} from "./write-core-main-agent-spine.js";
import {
  importedSessionCreatedAt,
  mergeSessionCreatedAt,
  writeImportedSessionCreatedAt,
} from "./write-core-session-created-at.js";
import { reconcileTerminalSession } from "./write-core-terminal-end.js";

export async function importPhaseSessionAndMainAgent(
  tx: Prisma.TransactionClient,
  ctx: ImportSessionContext,
  revisionToStamp: number = dataRevisionFor(ctx.parsePolicy)
): Promise<{
  existed: boolean;
  reactivated: boolean;
  sessionDataChanged: boolean;
  createdAtChanged: boolean;
  revisionStamped: boolean;
}> {
  const { session, harness, now, recentlyActive, mainId, detectBillingMode } =
    ctx;
  const existing = await getImportSession(tx, session.sessionId);
  let reactivated = false;
  let sessionDataChanged = true;
  let createdAtChanged = false;
  let revisionStamped = !existing;
  const billingMode =
    safe(() => detectBillingMode(harness, session.model ?? null)) ?? "unknown";
  const incomingCreatedAt = importedSessionCreatedAt(session);
  const definitionWriteHashes = sessionDefinitionWritesText(session);

  if (existing) {
    const newMetadata = ctx.sessionMetadata;
    const nextName = session.name ?? existing.name;
    const freshModelIsRealId =
      session.model != null && session.modelIsFallback !== true;
    const modelUpgrade = freshModelIsRealId && existing.model !== session.model;
    const contentChanged =
      existing.metadata !== newMetadata ||
      nextName !== existing.name ||
      modelUpgrade ||
      existing.definitionWriteHashes !== definitionWriteHashes;
    const revisionChanged =
      existing.dataRevision !== dataRevisionFor(ctx.parsePolicy);
    const nextCreatedAt = mergeSessionCreatedAt(
      existing.createdAt,
      incomingCreatedAt
    );
    createdAtChanged =
      nextCreatedAt !== null && nextCreatedAt !== existing.createdAt;
    sessionDataChanged = contentChanged;
    revisionStamped = contentChanged || revisionChanged;
    const modelSetClause = freshModelIsRealId
      ? "model = $2"
      : "model = COALESCE(model, $2)";
    if (contentChanged) {
      const contentWatermark = await readSessionSyncWatermarkTarget(
        tx,
        session.sessionId,
        now
      );
      await tx.$executeRawUnsafe(
        `UPDATE sessions SET
          name = COALESCE($1, name),
          ${modelSetClause},
          cwd = COALESCE(cwd, $3),
          harness = CASE WHEN COALESCE(harness, '') = '' THEN $4 ELSE harness END,
          billing_mode = CASE WHEN COALESCE(billing_mode, '') IN ('', 'unknown') THEN $5 ELSE billing_mode END,
          metadata = $6,
          data_revision = $7,
          updated_at = COALESCE($8, updated_at),
          projection_known_good_revision = NULL,
          projection_candidate_revision = NULL,
          created_at = $9,
          definition_write_hashes = $11
         WHERE id = $10`,
        session.name ?? null,
        session.model ?? null,
        session.cwd ?? null,
        harness,
        billingMode,
        newMetadata,
        revisionToStamp,
        contentWatermark,
        nextCreatedAt,
        session.sessionId,
        definitionWriteHashes
      );
    } else if (revisionChanged) {
      await tx.$executeRawUnsafe(
        `UPDATE sessions SET
          name = COALESCE(name, $1),
          model = COALESCE(model, $2),
          cwd = COALESCE(cwd, $3),
          harness = CASE WHEN COALESCE(harness, '') = '' THEN $4 ELSE harness END,
          billing_mode = CASE WHEN COALESCE(billing_mode, '') IN ('', 'unknown') THEN $5 ELSE billing_mode END,
          data_revision = $6
         WHERE id = $7`,
        session.name ?? null,
        session.model ?? null,
        session.cwd ?? null,
        harness,
        billingMode,
        revisionToStamp,
        session.sessionId
      );
    }
    if (!contentChanged && createdAtChanged && nextCreatedAt !== null) {
      await writeImportedSessionCreatedAt(tx, {
        sessionId: session.sessionId,
        createdAt: nextCreatedAt,
        now,
      });
    }
    const isLive =
      existing.status === SESSION_STATUS.ACTIVE && existing.endedAt == null;
    if (recentlyActive && !isLive) {
      const reactivatedEndsWithError = resolveImportedEndsWithError(session)
        ? 1
        : 0;
      const reactivationWatermark = await readSessionSyncWatermarkTarget(
        tx,
        session.sessionId,
        now
      );
      await tx.$executeRawUnsafe(
        `UPDATE sessions SET status = '${SESSION_STATUS.ACTIVE}', ended_at = NULL, updated_at = COALESCE($1, updated_at), ends_with_error = $2 WHERE id = $3`,
        reactivationWatermark,
        reactivatedEndsWithError,
        session.sessionId
      );
      await tx.$executeRawUnsafe(
        `UPDATE agents SET status = '${DESKTOP_AGENT_STATUS.WAITING}', ended_at = NULL, current_tool = NULL, awaiting_input_since = $1, updated_at = $1 WHERE id = $2`,
        now,
        mainId
      );
      reactivated = true;
    }
    const sessionActiveNow = isLive || reactivated;
    if (sessionActiveNow) {
      await tx.$executeRawUnsafe(
        "UPDATE sessions SET ends_with_error = $1 WHERE id = $2",
        resolveImportedEndsWithError(session) ? 1 : 0,
        session.sessionId
      );
    }
    const reconciledTerminal = sessionActiveNow
      ? null
      : await reconcileTerminalSession(tx, { existing, mainId, now, session });
    const agentStatus =
      reconciledTerminal == null
        ? DESKTOP_AGENT_STATUS.WAITING
        : importedMainAgentStatus(reconciledTerminal.status);
    const agentEndedAt =
      reconciledTerminal == null ? null : (reconciledTerminal.endedAt ?? now);
    await tx.$executeRawUnsafe(
      `INSERT INTO agents (id, session_id, name, type, subagent_type, status, task, current_tool, started_at, updated_at, ended_at, parent_agent_id, metadata)
       VALUES ($1, $2, 'main', 'main', NULL, $3, NULL, NULL, $4, $5, $6, NULL, NULL)
       ON CONFLICT (id) DO NOTHING`,
      mainId,
      session.sessionId,
      agentStatus,
      session.startedAt,
      now,
      agentEndedAt
    );
  } else {
    const status = resolveImportedSessionStatus(session, recentlyActive);
    const isTerminal = TERMINAL_STATUS_SET.has(status);
    const endedAt = isTerminal ? (session.endedAt ?? now) : null;
    const endsWithError = resolveImportedEndsWithError(session) ? 1 : 0;
    const { importOwner } = session;
    const identity = buildSessionIdentityInsert(
      importOwner ? () => importOwner : ctx.getUserIdentity,
      15
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO sessions (id, name, status, cwd, model, started_at, updated_at, ended_at, harness, billing_mode, metadata, data_revision, ends_with_error, created_at, definition_write_hashes, ${identity.columns})
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, ${identity.placeholders})`,
      session.sessionId,
      session.name ?? null,
      status,
      session.cwd ?? null,
      session.model ?? null,
      session.startedAt,
      now,
      isTerminal ? (session.endedAt ?? null) : null,
      harness,
      billingMode,
      ctx.sessionMetadata,
      revisionToStamp,
      endsWithError,
      incomingCreatedAt.value,
      definitionWriteHashes,
      ...identity.values
    );
    const awaitingSince = recentlyActive && !isTerminal ? now : null;
    await upsertImportedMainAgentSpine(tx, {
      mainId,
      sessionId: session.sessionId,
      status: importedMainAgentStatus(status),
      awaitingSince,
      startedAt: session.startedAt,
      now,
      endedAt,
    });
  }

  return {
    existed: existing != null,
    reactivated,
    sessionDataChanged,
    createdAtChanged,
    revisionStamped,
  };
}
