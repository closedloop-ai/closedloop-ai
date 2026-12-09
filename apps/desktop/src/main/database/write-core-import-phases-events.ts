import { DESKTOP_AGENT_STATUS } from "./db-constants.js";
import { strOf, truncate } from "./db-helpers.js";
import {
  buildEventDedupKey,
  deterministicEventId,
} from "./deterministic-event-id.js";
import type { Prisma } from "./generated/client.js";
import {
  buildSubagentMetadata,
  importToolEventData,
  mintParserSubagentAgentIds,
  subagentName,
  subagentRowSpan,
} from "./import-metadata-builders.js";
import type { ImportSessionContext } from "./import-session-context.js";
import { buildValuesTuples, chunkRowsByParamCap } from "./sql-values-tuples.js";
import { buildSubagentAncestryIndex } from "./subagent-ancestry.js";
import {
  buildSubagentDedupIndex,
  DELEGATION_TOOL_NAMES,
  delegationClaimKey,
} from "./subagent-dedup.js";
import { computeSyncedEventRowFingerprint } from "./synced-child-row-fingerprint.js";

export async function importPhaseEvents(
  tx: Prisma.TransactionClient,
  ctx: ImportSessionContext,
  contentSignal?: EventContentSignal
): Promise<{ inserted: number; eventsChanged: boolean | null }> {
  const { session, now, mainId } = ctx;
  const storedBefore = await readEventContentFingerprint(
    tx,
    session.sessionId,
    contentSignal
  );
  const purgedSubagentIds = (
    await tx.$queryRawUnsafe<{ id: string }[]>(
      `SELECT id FROM agents WHERE ${purgedSubagentPredicate("$1")}`,
      session.sessionId
    )
  ).map((row) => row.id);
  await tx.$executeRawUnsafe(
    `DELETE FROM events WHERE session_id = $1 AND event_type IN
       ('Stop', 'PreToolUse', 'PostToolUse', 'TurnDuration', 'APIError', 'ToolError', 'Compaction')`,
    session.sessionId
  );
  await tx.$executeRawUnsafe(
    `DELETE FROM agents WHERE ${purgedSubagentPredicate("$1")}`,
    session.sessionId
  );
  const mintedSubagentIds = new Set<string>();

  const highWater = new Map<string, string>();
  const hwm = await tx.event.groupBy({
    by: ["eventType"],
    where: { sessionId: session.sessionId },
    _max: { createdAt: true },
  });
  for (const row of hwm) {
    if (row._max.createdAt) {
      highWater.set(row.eventType, row._max.createdAt);
    }
  }

  let inserted = 0;
  const importEventSeen = new Set<string>();
  const eventRowBuffer: [
    string,
    string,
    string,
    string,
    string | null,
    string | null,
    string | null,
    string,
    string | null,
  ][] = [];
  const addEvent = (
    eventType: string,
    agentId: string,
    ts: string | null,
    toolName: string | null,
    summary: string | null,
    data: string | null,
    discriminator?: string,
    gitBranch?: string | null
  ): void => {
    if (!ts) {
      return;
    }
    const prev = highWater.get(eventType);
    if (prev != null && ts <= prev) {
      return;
    }
    const dedupKey = buildEventDedupKey(eventType, ts, toolName, discriminator);
    if (importEventSeen.has(dedupKey)) {
      return;
    }
    importEventSeen.add(dedupKey);
    eventRowBuffer.push([
      deterministicEventId(
        session.sessionId,
        eventType,
        ts,
        toolName,
        discriminator
      ),
      session.sessionId,
      agentId,
      eventType,
      toolName,
      summary,
      data,
      ts,
      gitBranch ?? null,
    ]);
    inserted++;
  };
  const flushEventBuffer = async (): Promise<void> => {
    if (eventRowBuffer.length === 0) {
      return;
    }
    for (const chunk of chunkRowsByParamCap(eventRowBuffer, 9)) {
      const { tuples, params } = buildValuesTuples(chunk);
      await tx.$executeRawUnsafe(
        `INSERT INTO events (id, session_id, agent_id, event_type, tool_name, summary, data, created_at, git_branch) VALUES ${tuples.join(", ")} ON CONFLICT (id) DO NOTHING`,
        ...params
      );
    }
    eventRowBuffer.length = 0;
  };

  const parserSubagents = session.subagents ?? [];
  const subagentIdByNormalizedId = mintParserSubagentAgentIds(session);
  const dedupIndex = buildSubagentDedupIndex(
    session,
    parserSubagents,
    subagentIdByNormalizedId
  );
  const { parserAgentIdBySpawnToolUseId, spawnToolUseBySubagentId } =
    dedupIndex;
  const ancestry = buildSubagentAncestryIndex(
    session,
    subagentIdByNormalizedId,
    dedupIndex
  );
  for (const subagent of parserSubagents) {
    const agentId = subagentIdByNormalizedId.get(subagent.id);
    if (!agentId) {
      continue;
    }
    mintedSubagentIds.add(agentId);
    const resolved = ancestry.bySubagentId.get(subagent.id);
    const resolvedParentAgentId =
      resolved?.parentSubagentId == null
        ? null
        : (subagentIdByNormalizedId.get(resolved.parentSubagentId) ?? null);
    const parentAgentId = resolvedParentAgentId ?? mainId;
    const metadata = buildSubagentMetadata(subagent, resolved);
    const span = subagentRowSpan(
      subagent,
      spawnToolUseBySubagentId.get(subagent.id),
      session,
      now
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO agents (id, session_id, name, type, subagent_type, status, task, started_at, updated_at, ended_at, parent_agent_id, metadata)
       VALUES ($1, $2, $3, 'subagent', $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (id) DO NOTHING`,
      agentId,
      session.sessionId,
      truncate(subagent.name || "Subagent", 200),
      subagent.type ?? null,
      subagent.status === DESKTOP_AGENT_STATUS.ERROR
        ? DESKTOP_AGENT_STATUS.ERROR
        : DESKTOP_AGENT_STATUS.COMPLETED,
      subagent.task || null,
      span.startedAt,
      now,
      span.endedAt,
      parentAgentId,
      metadata
    );
    for (const [idx, tu] of (subagent.toolUses ?? []).entries()) {
      addEvent(
        "PostToolUse",
        agentId,
        tu.timestamp,
        tu.name,
        null,
        importToolEventData(tu),
        tu.id ?? `${subagent.id}:${idx}`,
        tu.gitBranch ?? null
      );
    }
  }

  for (const ts of session.messageTimestamps ?? []) {
    addEvent("Stop", mainId, ts, null, null, null);
  }
  for (const [idx, tu] of (session.toolUses ?? []).entries()) {
    const linkedAgentId =
      tu.subagentId == null
        ? null
        : subagentIdByNormalizedId.get(tu.subagentId);
    if (linkedAgentId) {
      continue;
    }
    if (DELEGATION_TOOL_NAMES.has(tu.name)) {
      const twinClaimKey = delegationClaimKey(tu);
      const spawnedParserAgentId = twinClaimKey
        ? parserAgentIdBySpawnToolUseId.get(twinClaimKey)
        : undefined;
      if (spawnedParserAgentId) {
        addEvent(
          "PreToolUse",
          spawnedParserAgentId,
          tu.timestamp,
          tu.name,
          "Spawned subagent",
          importToolEventData(tu),
          tu.id ?? String(idx),
          tu.gitBranch ?? null
        );
        continue;
      }
      const subId = `${session.sessionId}-sub-${tu.id ?? idx}`;
      mintedSubagentIds.add(subId);
      const input = (tu.input ?? {}) as Record<string, unknown>;
      const prompt = strOf(input.prompt);
      const endedAt =
        tu.resultTimestamp ?? tu.timestamp ?? session.endedAt ?? now;
      await tx.$executeRawUnsafe(
        `INSERT INTO agents (id, session_id, name, type, subagent_type, status, task, started_at, updated_at, ended_at, parent_agent_id)
         VALUES ($1, $2, $3, 'subagent', $4, 'completed', $5, $6, $7, $8, $9)
         ON CONFLICT (id) DO NOTHING`,
        subId,
        session.sessionId,
        subagentName(tu),
        strOf(input.subagent_type) ?? null,
        prompt || null,
        tu.timestamp ?? session.startedAt,
        now,
        endedAt,
        mainId
      );
      addEvent(
        "PreToolUse",
        subId,
        tu.timestamp,
        tu.name,
        "Spawned subagent",
        importToolEventData(tu),
        tu.id ?? String(idx),
        tu.gitBranch ?? null
      );
    } else {
      addEvent(
        "PostToolUse",
        linkedAgentId ?? mainId,
        tu.timestamp,
        tu.name,
        null,
        importToolEventData(tu),
        tu.id ?? String(idx),
        tu.gitBranch ?? null
      );
    }
  }
  for (const td of session.turnDurations ?? []) {
    addEvent(
      "TurnDuration",
      mainId,
      td.timestamp,
      null,
      String(td.durationMs),
      null
    );
  }
  for (const err of session.apiErrors ?? []) {
    addEvent(
      "APIError",
      mainId,
      err.timestamp,
      null,
      err.message ?? err.type ?? null,
      null
    );
  }
  for (const err of session.toolResultErrors ?? []) {
    addEvent(
      "ToolError",
      mainId,
      err.timestamp,
      null,
      truncate(err.content, 200),
      null
    );
  }
  if (session.compactions?.length) {
    const compactions = session.compactions as Array<{
      uuid: string | null;
      timestamp: string | null;
    }>;
    for (const c of compactions) {
      if (c.timestamp) {
        addEvent(
          "Compaction",
          mainId,
          c.timestamp,
          null,
          "Context compaction",
          null
        );
      }
    }
  }
  await flushEventBuffer();
  await sweepDroppedSubagentEvents(
    tx,
    session.sessionId,
    purgedSubagentIds.filter((id) => !mintedSubagentIds.has(id))
  );
  const storedAfter = await readEventContentFingerprint(
    tx,
    session.sessionId,
    contentSignal
  );
  return {
    inserted,
    eventsChanged:
      storedBefore === null || storedAfter === null
        ? null
        : storedAfter !== storedBefore,
  };
}

export type EventContentSignal = {
  hasRowDigest: boolean;
};

function readEventContentFingerprint(
  tx: Prisma.TransactionClient,
  sessionId: string,
  contentSignal: EventContentSignal | undefined
): Promise<string | null> {
  if (!contentSignal) {
    return Promise.resolve(null);
  }
  return computeSyncedEventRowFingerprint(
    tx,
    sessionId,
    contentSignal.hasRowDigest
  );
}

function purgedSubagentPredicate(sessionParam: string): string {
  return `session_id = ${sessionParam} AND type = 'subagent'
       AND (id LIKE '%-sub-%' OR id LIKE '%-parser-sub-%')
       AND status IN ('${DESKTOP_AGENT_STATUS.COMPLETED}', '${DESKTOP_AGENT_STATUS.ERROR}')`;
}

async function sweepDroppedSubagentEvents(
  tx: Prisma.TransactionClient,
  sessionId: string,
  droppedAgentIds: string[]
): Promise<void> {
  if (droppedAgentIds.length === 0) {
    return;
  }
  for (const chunk of chunkRowsByParamCap(
    droppedAgentIds.map((id) => [id]),
    1
  )) {
    const placeholders = chunk.map((_, index) => `$${index + 2}`).join(", ");
    await tx.$executeRawUnsafe(
      `DELETE FROM events WHERE session_id = $1 AND agent_id IN (${placeholders})`,
      sessionId,
      ...chunk.flat()
    );
  }
}
