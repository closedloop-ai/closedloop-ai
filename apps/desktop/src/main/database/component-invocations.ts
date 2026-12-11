import {
  AgentComponentInvocationAnchorKind,
  type AgentComponentInvocationCompleteGeneration,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import type {
  Harness,
  NormalizedSession,
  NormalizedToolUse,
} from "@repo/lib/harness/types";
import { OutboxStatus } from "../../shared/sync-lane-contract.js";
import { AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY } from "../agent-sync/agent-component-invocation-sync-constants.js";
import { computeAgentComponentInvocationGenerationId } from "../agent-sync/agent-component-invocation-sync-payload.js";
import { dataRevisionFor } from "../collectors/engine/data-revision.js";
import type { ParsePolicy } from "../parse-policy/parse-policy.js";
import {
  applyArtifactLinkAttribution,
  loadInvocationArtifactAttributions,
} from "./component-invocation-artifact-link-attribution.js";
import {
  agentIdForTool,
  buildToolCandidateContext,
  parentAgentIdFor,
  parentAgentIdForTool,
  relationshipForTool,
  type ToolCandidateContext,
} from "./component-invocation-candidate-context.js";
import { commandCandidates } from "./component-invocation-command-candidates.js";
import {
  measuredToolInvocationTiming,
  omitAmbiguousInvocationTimings,
  stampInvocationDurations,
} from "./component-invocation-duration.js";
import {
  reportFindingsAttribution,
  stampCodeReviewFindingsOnCandidates,
} from "./component-invocation-findings-attribution.js";
import {
  storedResultPayloadFootprint,
  withCandidateFootprint,
} from "./component-invocation-footprint-sources.js";
import { hookCandidates } from "./component-invocation-hook-candidates.js";
import {
  preserveStrongerEvidence,
  readPriorEvidence,
  restoreStableInvocationIdentities,
  restoreStoredTimingAmbiguity,
} from "./component-invocation-identity-restore.js";
import {
  ensureInvocationComponents,
  ensureInvocationVersions,
} from "./component-invocation-inventory-writes.js";
import {
  asRecord,
  parseRecord,
  stringValue,
} from "./component-invocation-json.js";
import {
  reportInvocationLineReconciliation,
  storedDiffDelta,
} from "./component-invocation-line-reconciliation.js";
import {
  baseCandidate,
  classifyToolInvocationKind,
  markdownCandidate,
} from "./component-invocation-markdown-candidate.js";
import { relinkInvocationRows } from "./component-invocation-relink.js";
import {
  type AgentComponentInvocationCandidate,
  compareCandidates,
  insertInvocationRows,
} from "./component-invocation-row-writer.js";
import {
  type SkillShadowSkillOccurrence,
  skillShadowSkillOccurrences,
} from "./component-invocation-skill-shadow.js";
import {
  applyStoredSpawnClaimKeys,
  priorResolvedCommandKeys,
  storedAgentCandidates,
  storedBaseCandidate,
  storedCommandCandidates,
} from "./component-invocation-stored-candidates.js";
import {
  classifyStoredTool,
  storedProviderToolUseId,
} from "./component-invocation-stored-event-fields.js";
import {
  parserSubagentCandidates,
  spawnedSubagentCandidates,
} from "./component-invocation-subagent-candidates.js";
import {
  readStoredInvocationRows,
  storedRowToSyncItem,
} from "./component-invocation-sync-item.js";
import { collectToolCandidates } from "./component-invocation-tool-candidates.js";
import { undeliverableInvocationSetId } from "./component-invocation-undeliverable-id.js";
import { rebuildAgentComponentSessionUsageFromInvocations } from "./component-session-usage-rollup.js";
import { toolInvocationPredicate } from "./db-helpers.js";
import { deterministicEventId } from "./deterministic-event-id.js";
import type { Prisma } from "./generated/client.js";
import { buildInvocationSyncParts } from "./invocation-sync-parts-builder.js";
import { bumpInvocationSyncTemplateRevision } from "./invocation-sync-template-revision.js";
import { stampOtelAttributionOnCandidates } from "./otel-seeded-invocation-candidate.js";
import { advanceSessionSyncWatermark } from "./session-sync-watermark.js";
import { DELEGATION_TOOL_NAMES } from "./subagent-dedup.js";
import {
  storedToolResultSucceeded,
  toolUseSucceeded,
} from "./tool-result-outcome.js";

export type InvocationKind =
  (typeof AgentComponentInvocationKind)[keyof typeof AgentComponentInvocationKind];

type StoredSessionFreshnessRow = {
  id: string;
  updated_at: string;
  data_revision: number;
};

export function deriveAgentComponentInvocationCandidates(
  session: NormalizedSession,
  mainAgentId: string,
  now: string,
  harness: Harness | null = null,
  policy?: ParsePolicy
): AgentComponentInvocationCandidate[] {
  const context = buildToolCandidateContext(
    session,
    mainAgentId,
    now,
    harness,
    policy
  );
  const spawned = spawnedSubagentCandidates(context, markdownCandidate);
  const skills = skillCandidates(context);
  const candidates = [
    ...toolCandidates(context),
    ...skills.candidates,
    ...commandCandidates(context, markdownCandidate, skills.shadowOccurrences),
    ...hookCandidates(context, markdownCandidate),
    ...spawned.candidates,
    ...parserSubagentCandidates(
      context,
      markdownCandidate,
      spawned.representedSubagentIds
    ),
  ];
  stampInvocationDurations(session, candidates);
  candidates.sort(compareCandidates);
  for (const [sequence, candidate] of candidates.entries()) {
    candidate.sequence = sequence;
    candidate.gitBranch = null;
    candidate.repositoryFullName = null;
  }
  const deduped = dedupeCandidates(candidates);
  linkSubagentParentExternalInvocations(deduped);
  return deduped;
}

function toolCandidates(
  context: ToolCandidateContext
): AgentComponentInvocationCandidate[] {
  return collectToolCandidates(
    context.session,
    (toolUse, sourceOrder) =>
      toolInvocationCandidate(toolUse, sourceOrder, sourceOrder, context),
    context.parsePolicy
  );
}

function skillCandidates(context: ToolCandidateContext): {
  candidates: AgentComponentInvocationCandidate[];
  shadowOccurrences: SkillShadowSkillOccurrence[];
} {
  const candidates: AgentComponentInvocationCandidate[] = [];
  const shadowOccurrences: SkillShadowSkillOccurrence[] = [];
  const seenIds = new Set<string>();
  for (const [index, skill] of (context.session.skills ?? []).entries()) {
    const externalInvocationId =
      skill.providerToolUseId ??
      `skill:${index}:${skill.timestamp ?? "unknown"}:${skill.name}`;
    seenIds.add(externalInvocationId);
    const candidate = skillCandidate(
      context,
      skill,
      index,
      externalInvocationId
    );
    candidates.push(candidate);
    shadowOccurrences.push({
      bareName: skill.normalizedName ?? skill.name,
      invokedAt: skill.timestamp,
      subagent: candidate.parentAgentId !== null,
    });
  }
  appendLegacySkillToolCandidates(
    context,
    candidates,
    seenIds,
    shadowOccurrences
  );
  return { candidates, shadowOccurrences };
}

function skillCandidate(
  context: ToolCandidateContext,
  skill: NormalizedSession["skills"][number],
  index: number,
  externalInvocationId: string
): AgentComponentInvocationCandidate {
  const { session, mainAgentId, now } = context;
  const subagentId = skill.subagentId ?? null;
  const hasSubagent = subagentId !== null;
  const toolUseIndex = skillToolUseIndex(session, index);
  const timestampOrdinal =
    skill.timestamp && toolUseIndex !== null
      ? toolTimestampOrdinal(session, toolUseIndex)
      : null;
  const anchor = invocationEventAnchor({
    session,
    timestamp: skill.timestamp,
    providerId: skill.providerToolUseId ?? null,
    timestampOrdinal,
    eventType: "PostToolUse",
    toolName: "Skill",
  });
  return markdownCandidate({
    session,
    mainAgentId,
    externalInvocationId,
    externalSourceId: skill.providerToolUseId ?? null,
    providerToolUseId: skill.providerToolUseId ?? null,
    componentKind: AgentComponentInvocationKind.Skill,
    componentKey: skill.normalizedName ?? skill.name,
    rawName: skill.rawName ?? skill.name,
    normalizedName: skill.normalizedName ?? skill.name,
    invokedAt: skill.timestamp,
    sourceOrder: 100_000 + index,
    agentId: hasSubagent
      ? (context.parserAgentIdById.get(subagentId) ?? mainAgentId)
      : mainAgentId,
    parentAgentId: hasSubagent
      ? parentAgentIdFor(session, subagentId, mainAgentId)
      : null,
    relationship: hasSubagent
      ? AgentComponentInvocationRelationship.Associated
      : AgentComponentInvocationRelationship.Direct,
    anchorKind: anchor.anchorKind,
    anchorValue: anchor.anchorValue,
    snapshot: skill.definitionSnapshot,
    ...(skill.usage ? { usage: skill.usage } : {}),
    focusedEvidence: context.evidenceByInvocationId.get(externalInvocationId),
    externalAgentId: hasSubagent
      ? (context.externalAgentIdById.get(subagentId) ?? subagentId)
      : null,
    parentExternalInvocationId: null,
    now,
  });
}

function appendLegacySkillToolCandidates(
  context: ToolCandidateContext,
  candidates: AgentComponentInvocationCandidate[],
  seenIds: ReadonlySet<string>,
  shadowOccurrences: SkillShadowSkillOccurrence[]
): void {
  const { session } = context;
  for (const [index, toolUse] of (session.toolUses ?? []).entries()) {
    if (!(toolUse.name === "Skill" && toolUse.skillName)) {
      continue;
    }
    const externalInvocationId =
      toolUse.providerToolUseId ??
      toolUse.id ??
      `skill:${index}:${toolUse.timestamp ?? "unknown"}:${toolUse.skillName}`;
    if (seenIds.has(externalInvocationId)) {
      continue;
    }
    const candidate = legacySkillToolCandidate(
      context,
      toolUse,
      index,
      externalInvocationId
    );
    candidates.push(candidate);
    shadowOccurrences.push({
      bareName: toolUse.skillName,
      invokedAt: toolUse.timestamp,
      subagent: candidate.parentAgentId !== null,
    });
  }
}

function legacySkillToolCandidate(
  context: ToolCandidateContext,
  toolUse: NormalizedToolUse,
  index: number,
  externalInvocationId: string
): AgentComponentInvocationCandidate {
  const { session, mainAgentId, now } = context;
  const skillName = toolUse.skillName ?? toolUse.name;
  const providerId = toolUse.providerToolUseId ?? toolUse.id ?? null;
  const anchor = invocationEventAnchor({
    session,
    timestamp: toolUse.timestamp,
    providerId,
    timestampOrdinal: toolTimestampOrdinal(session, index),
    eventType: "PostToolUse",
    toolName: "Skill",
  });
  return markdownCandidate({
    session,
    mainAgentId,
    externalInvocationId,
    externalSourceId: toolUse.providerToolUseId ?? toolUse.id ?? null,
    providerToolUseId: toolUse.providerToolUseId ?? toolUse.id ?? null,
    componentKind: AgentComponentInvocationKind.Skill,
    componentKey: toolUse.normalizedName ?? skillName,
    rawName: toolUse.rawName ?? skillName,
    normalizedName: toolUse.normalizedName ?? skillName,
    invokedAt: toolUse.timestamp,
    sourceOrder: 150_000 + index,
    agentId: agentIdForTool(toolUse, context),
    parentAgentId: parentAgentIdForTool(toolUse, context),
    relationship: relationshipForTool(toolUse),
    anchorKind: anchor.anchorKind,
    anchorValue: anchor.anchorValue,
    snapshot: toolUse.definitionSnapshot,
    focusedEvidence: context.evidenceByInvocationId.get(externalInvocationId),
    externalAgentId:
      toolUse.subagentId == null
        ? null
        : (context.externalAgentIdById.get(toolUse.subagentId) ??
          toolUse.subagentId),
    parentExternalInvocationId: null,
    now,
  });
}

export async function materializeAgentComponentInvocations(
  tx: Prisma.TransactionClient,
  session: NormalizedSession,
  mainAgentId: string,
  now: string,
  harness: Harness,
  log: (message: string) => void,
  parsePolicy: ParsePolicy
): Promise<{ invocationSetChanged: boolean }> {
  const before = await loadAgentComponentInvocationCompleteGeneration(
    tx,
    session.sessionId
  );
  const candidates = deriveAgentComponentInvocationCandidates(
    session,
    mainAgentId,
    now,
    harness,
    parsePolicy
  );
  applyArtifactLinkAttribution(
    candidates,
    await loadInvocationArtifactAttributions(tx, session.sessionId)
  );
  const priorRows = await readPriorEvidence(tx, session.sessionId);
  restoreStableInvocationIdentities(candidates, priorRows);
  linkSubagentParentExternalInvocations(candidates);
  const priorById = new Map(
    priorRows.map((row) => [row.external_invocation_id, row])
  );
  for (const candidate of candidates) {
    preserveStrongerEvidence(
      candidate,
      priorById.get(candidate.externalInvocationId)
    );
  }

  await stampOtelAttributionOnCandidates(
    tx,
    session.sessionId,
    candidates,
    now,
    log
  );
  reportFindingsAttribution(
    session.sessionId,
    await stampCodeReviewFindingsOnCandidates(session, candidates),
    log
  );
  await ensureInvocationComponents(tx, candidates, now, log);
  await ensureInvocationVersions(tx, candidates, now);
  await tx.$executeRawUnsafe(
    "DELETE FROM agent_component_invocations WHERE session_id = $1",
    session.sessionId
  );
  await insertInvocationRows(tx, session.sessionId, candidates, log);
  reportInvocationLineReconciliation(session, candidates, log);
  await relinkInvocationRows(tx, [session.sessionId]);
  await enqueueInvocationGeneration(tx, session.sessionId, now, {
    dataRevision: dataRevisionFor(parsePolicy),
  });
  const after = await loadAgentComponentInvocationCompleteGeneration(
    tx,
    session.sessionId
  );
  return {
    invocationSetChanged:
      before?.externalGenerationId !== after?.externalGenerationId,
  };
}

export async function ensureStoredAgentComponentInvocations(
  tx: Prisma.TransactionClient,
  sessionIds: string[],
  now: string,
  log: (message: string) => void
): Promise<void> {
  for (const sessionId of sessionIds) {
    const countRows = await tx.$queryRawUnsafe<{ n: number }[]>(
      "SELECT COUNT(*) AS n FROM agent_component_invocations WHERE session_id = $1",
      sessionId
    );
    if (Number(countRows[0]?.n ?? 0) > 0) {
      continue;
    }
    const candidates = await storedCandidates(tx, sessionId, now, new Set());
    await stampOtelAttributionOnCandidates(tx, sessionId, candidates, now, log);
    await ensureInvocationComponents(tx, candidates, now, log);
    await insertInvocationRows(tx, sessionId, candidates, log);
    await relinkInvocationRows(tx, [sessionId]);
  }
}

export async function rebuildAgentComponentInvocationsFromStoredRows(
  tx: Prisma.TransactionClient,
  sessionId: string,
  targetDataRevision: number,
  now: string,
  log: (message: string) => void
): Promise<{ invocationSetChanged: boolean }> {
  const before = await loadAgentComponentInvocationCompleteGeneration(
    tx,
    sessionId
  );
  const priorRows = await readPriorEvidence(tx, sessionId);
  const candidates = await storedCandidates(
    tx,
    sessionId,
    now,
    priorResolvedCommandKeys(priorRows)
  );
  restoreStableInvocationIdentities(candidates, priorRows);
  restoreStoredTimingAmbiguity(candidates, priorRows);
  linkSubagentParentExternalInvocations(candidates);
  const priorById = new Map(
    priorRows.map((row) => [row.external_invocation_id, row])
  );
  for (const candidate of candidates) {
    preserveStrongerEvidence(
      candidate,
      priorById.get(candidate.externalInvocationId)
    );
  }
  await stampOtelAttributionOnCandidates(tx, sessionId, candidates, now, log);
  await ensureInvocationComponents(tx, candidates, now, log);
  await ensureInvocationVersions(tx, candidates, now);
  await tx.$executeRawUnsafe(
    "DELETE FROM agent_component_invocations WHERE session_id = $1",
    sessionId
  );
  await insertInvocationRows(tx, sessionId, candidates, log);
  await relinkInvocationRows(tx, [sessionId]);
  await rebuildAgentComponentSessionUsageFromInvocations(tx, [sessionId]);
  const after = await loadAgentComponentInvocationCompleteGeneration(
    tx,
    sessionId
  );
  const invocationSetChanged =
    before?.externalGenerationId !== after?.externalGenerationId;
  if (invocationSetChanged) {
    await advanceSessionSyncWatermark(tx, sessionId, now);
    await enqueueInvocationGeneration(tx, sessionId, now, {
      dataRevision: targetDataRevision,
    });
  }
  await tx.$executeRawUnsafe(
    "UPDATE sessions SET data_revision = $1 WHERE id = $2",
    targetDataRevision,
    sessionId
  );
  return { invocationSetChanged };
}

export async function loadAgentComponentInvocationCompleteGeneration(
  tx: Pick<Prisma.TransactionClient, "$queryRawUnsafe">,
  sessionId: string,
  sourceSequence = 0
): Promise<AgentComponentInvocationCompleteGeneration | null> {
  const sessions = await tx.$queryRawUnsafe<StoredSessionFreshnessRow[]>(
    "SELECT id, updated_at, data_revision FROM sessions WHERE id = $1",
    sessionId
  );
  const session = sessions[0];
  if (!session) {
    return null;
  }
  const rows = await readStoredInvocationRows(tx, sessionId);
  const items = rows.map(storedRowToSyncItem);
  let externalGenerationId: string;
  try {
    externalGenerationId = computeAgentComponentInvocationGenerationId(
      sessionId,
      items
    );
  } catch (error) {
    externalGenerationId = undeliverableInvocationSetId(
      error,
      sessionId,
      items
    );
  }
  return {
    externalSessionId: sessionId,
    externalGenerationId,
    sourceUpdatedAt: session.updated_at,
    dataRevision: Number(session.data_revision),
    sourceSequence,
    items,
  };
}

export async function enqueueInvocationGeneration(
  tx: Prisma.TransactionClient,
  sessionId: string,
  now: string,
  freshnessOverride?: { dataRevision: number }
): Promise<void> {
  const cursors = await tx.$queryRawUnsafe<
    { external_generation_id: string; source_sequence: number }[]
  >(
    `SELECT external_generation_id, source_sequence
       FROM agent_component_invocation_sync_cursors
      WHERE source_key = $1 AND external_session_id = $2
      LIMIT 1`,
    AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
    sessionId
  );
  const cursor = cursors[0];
  const nextSequence = Number(cursor?.source_sequence ?? -1) + 1;
  const projected = await loadAgentComponentInvocationCompleteGeneration(
    tx,
    sessionId,
    nextSequence
  );
  const generation =
    projected && freshnessOverride
      ? { ...projected, ...freshnessOverride }
      : projected;
  if (
    !generation ||
    cursor?.external_generation_id === generation.externalGenerationId
  ) {
    return;
  }
  await tx.$executeRawUnsafe(
    `DELETE FROM agent_component_invocation_sync_outbox
      WHERE source_key = $1 AND external_session_id = $2`,
    AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
    sessionId
  );
  const { parts, localError, localErrorDetail } =
    buildInvocationSyncParts(generation);
  if (localError) {
    await tx.$executeRawUnsafe(
      `INSERT INTO agent_component_invocation_sync_outbox
         (source_key, external_session_id, external_generation_id, part_index,
          part_count, part_hash, source_updated_at, data_revision,
          source_sequence, payload, status, attempt_count, next_attempt_at,
          last_error, created_at, updated_at)
       VALUES ($1, $2, $3, 0, 1, $3, $4, $5, $6, $7, $8, 0, NULL,
               $9, $10, $10)`,
      AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
      sessionId,
      generation.externalGenerationId,
      generation.sourceUpdatedAt,
      generation.dataRevision,
      generation.sourceSequence,
      JSON.stringify({
        error: localError,
        ...(localErrorDetail ? { detail: localErrorDetail } : {}),
        itemCount: generation.items.length,
      }),
      OutboxStatus.DeadLettered,
      localError,
      now
    );
  } else {
    for (const part of parts) {
      await tx.$executeRawUnsafe(
        `INSERT INTO agent_component_invocation_sync_outbox
           (source_key, external_session_id, external_generation_id, part_index,
            part_count, part_hash, source_updated_at, data_revision,
            source_sequence, payload, status, attempt_count, pending_since,
            created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0, $12, $12, $12)
         ON CONFLICT (source_key, external_session_id, external_generation_id, part_index)
         DO NOTHING`,
        AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        sessionId,
        part.externalGenerationId,
        part.partIndex,
        part.partCount,
        part.partHash,
        part.sourceUpdatedAt,
        part.dataRevision,
        part.sourceSequence,
        JSON.stringify(part),
        OutboxStatus.Pending,
        now
      );
    }
  }
  await tx.$executeRawUnsafe(
    `INSERT INTO agent_component_invocation_sync_cursors
       (source_key, external_session_id, external_generation_id,
        source_sequence, updated_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (source_key, external_session_id) DO UPDATE SET
       external_generation_id = excluded.external_generation_id,
       source_sequence = excluded.source_sequence,
       updated_at = excluded.updated_at`,
    AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
    sessionId,
    generation.externalGenerationId,
    generation.sourceSequence,
    now
  );
  await bumpInvocationSyncTemplateRevision(tx, now);
}

function toolInvocationCandidate(
  toolUse: NormalizedToolUse,
  index: number,
  sourceOrder: number,
  context: ToolCandidateContext
): AgentComponentInvocationCandidate {
  const { session, now } = context;
  const providerId = toolUse.providerToolUseId ?? toolUse.id ?? null;
  const externalInvocationId =
    providerId ??
    `tool:${index}:${toolUse.timestamp ?? "unknown"}:${toolUse.name}`;
  const isMcp = toolUse.kind === "mcp" || toolUse.name.startsWith("mcp__");
  const componentKind = classifyToolInvocationKind(toolUse, isMcp);
  const componentKey = isMcp
    ? (toolUse.mcpServer ?? toolUse.name)
    : (toolUse.normalizedName ?? toolUse.name);
  const timestamp = toolUse.timestamp;
  const eventType = DELEGATION_TOOL_NAMES.has(toolUse.name)
    ? "PreToolUse"
    : "PostToolUse";
  const anchor = invocationEventAnchor({
    session,
    timestamp,
    providerId,
    timestampOrdinal: toolTimestampOrdinal(session, index),
    eventType,
    toolName: toolUse.name,
  });
  return baseCandidate({
    session,
    externalInvocationId,
    externalSourceId: providerId,
    componentKind,
    componentKey,
    rawName: toolUse.rawName ?? toolUse.name,
    normalizedName: toolUse.normalizedName ?? toolUse.name,
    invokedAt: toolUse.timestamp,
    ...(providerId === null
      ? measuredToolInvocationTiming(
          componentKind,
          toolUse.timestamp,
          toolUse.resultTimestamp
        )
      : {}),
    sourceOrder,
    agentId: agentIdForTool(toolUse, context),
    parentAgentId: parentAgentIdForTool(toolUse, context),
    relationship: relationshipForTool(toolUse),
    anchorKind: anchor.anchorKind,
    anchorValue: anchor.anchorValue,
    providerToolUseId: providerId,
    succeeded: toolUseSucceeded(toolUse, context.harness),
    ...(toolUse.diffDelta ? { diffDelta: toolUse.diffDelta } : {}),
    evidencePointer:
      toolUse.subagentId == null
        ? null
        : {
            externalAgentId:
              context.externalAgentIdById.get(toolUse.subagentId) ??
              toolUse.subagentId,
          },
    ...(DELEGATION_TOOL_NAMES.has(toolUse.name)
      ? {}
      : withCandidateFootprint(toolUse.outputFootprintTokens)),
    now,
  });
}

function linkSubagentParentExternalInvocations(
  candidates: AgentComponentInvocationCandidate[]
): void {
  const externalInvocationIdByAgentId = new Map(
    candidates.flatMap((candidate) => {
      if (
        candidate.componentKind !== AgentComponentInvocationKind.Subagent ||
        !candidate.agentId
      ) {
        return [];
      }
      return [[candidate.agentId, candidate.externalInvocationId] as const];
    })
  );
  for (const candidate of candidates) {
    if (candidate.componentKind !== AgentComponentInvocationKind.Subagent) {
      continue;
    }
    const parentExternalInvocationId = candidate.parentAgentId
      ? externalInvocationIdByAgentId.get(candidate.parentAgentId)
      : undefined;
    if (!parentExternalInvocationId) {
      continue;
    }
    candidate.evidencePointer = {
      ...(candidate.evidencePointer ?? {}),
      parentExternalInvocationId,
    };
  }
}

async function storedCandidates(
  tx: Prisma.TransactionClient,
  sessionId: string,
  now: string,
  priorResolvedCommandKeys: ReadonlySet<string>
): Promise<AgentComponentInvocationCandidate[]> {
  const sessionRows = await tx.$queryRawUnsafe<
    { metadata: string | null; harness: string | null }[]
  >("SELECT metadata, harness FROM sessions WHERE id = $1", sessionId);
  const sessionRow = sessionRows[0];
  if (!sessionRow) {
    return [];
  }
  const storedEvents = await storedEventCandidates(
    tx,
    sessionId,
    sessionRow,
    null,
    now
  );
  const storedSubagents = await storedAgentCandidates(
    tx,
    sessionId,
    null,
    null,
    now
  );
  applyStoredSpawnClaimKeys(
    storedSubagents,
    storedEvents,
    DELEGATION_TOOL_NAMES
  );
  const candidates = [
    ...storedEvents,
    ...storedSubagents,
    ...(await storedCommandCandidates({
      tx,
      sessionId,
      metadata: sessionRow.metadata,
      gitBranch: null,
      repositoryFullName: null,
      now,
      skillOccurrences: skillShadowSkillOccurrences(storedEvents),
      priorResolvedCommandKeys,
    })),
  ];
  applyArtifactLinkAttribution(
    candidates,
    await loadInvocationArtifactAttributions(tx, sessionId)
  );
  candidates.sort(compareCandidates);
  for (const [sequence, candidate] of candidates.entries()) {
    candidate.sequence = sequence;
  }
  const deduped = dedupeCandidates(candidates);
  linkSubagentParentExternalInvocations(deduped);
  return deduped;
}

async function storedEventCandidates(
  tx: Prisma.TransactionClient,
  sessionId: string,
  sessionRow: { metadata: string | null; harness: string | null },
  repositoryFullName: string | null,
  now: string
): Promise<AgentComponentInvocationCandidate[]> {
  const [rows, agentRows] = await Promise.all([
    tx.$queryRawUnsafe<StoredEventRow[]>(
      `SELECT id, agent_id, tool_name, data, created_at
         FROM events
        WHERE session_id = $1 AND ${toolInvocationPredicate("tool_name")}
        ORDER BY created_at, id`,
      sessionId
    ),
    tx.$queryRawUnsafe<
      {
        id: string;
        parent_agent_id: string | null;
      }[]
    >(
      `SELECT id, parent_agent_id
         FROM agents
        WHERE session_id = $1`,
      sessionId
    ),
  ]);
  const agentParentMap = new Map(
    agentRows.map((a) => [a.id, { parentAgentId: a.parent_agent_id }])
  );
  const metadataMessageCounts = storedTimelineMessageCounts(
    sessionRow.metadata
  );
  const precedingEventCounts = new Map<string, number>();
  return omitAmbiguousInvocationTimings(
    rows.map((row, index) => {
      const timestampOrdinal =
        (metadataMessageCounts.get(row.created_at) ?? 0) +
        (precedingEventCounts.get(row.created_at) ?? 0);
      precedingEventCounts.set(
        row.created_at,
        (precedingEventCounts.get(row.created_at) ?? 0) + 1
      );
      const parentAgentId = row.agent_id
        ? (agentParentMap.get(row.agent_id)?.parentAgentId ?? null)
        : null;
      return storedEventCandidate(
        { sessionId, harness: sessionRow.harness },
        row,
        index,
        timestampOrdinal,
        repositoryFullName,
        now,
        parentAgentId
      );
    })
  );
}

function storedEventCandidate(
  { sessionId, harness }: { sessionId: string; harness: string | null },
  row: StoredEventRow,
  index: number,
  timestampOrdinal: number,
  repositoryFullName: string | null,
  now: string,
  parentAgentId?: string | null
): AgentComponentInvocationCandidate {
  const data = parseRecord(row.data);
  const classified = classifyStoredTool(row.tool_name, data);
  const providerToolUseId = storedProviderToolUseId(data);
  const diffDelta = storedDiffDelta(data);
  const timing = measuredToolInvocationTiming(
    classified.kind,
    row.created_at,
    data?.resultTimestamp
  );
  return storedBaseCandidate({
    ...storedResultPayloadFootprint(classified.kind, data),
    ...timing,
    sessionId,
    externalInvocationId: providerToolUseId ?? row.id,
    externalSourceId: providerToolUseId,
    agentId: row.agent_id,
    parentAgentId: parentAgentId ?? null,
    componentKind: classified.kind,
    componentKey: classified.key,
    rawName: row.tool_name,
    normalizedName: classified.key,
    invokedAt: row.created_at,
    sourceOrder: index,
    anchorKind: providerToolUseId
      ? AgentComponentInvocationAnchorKind.Event
      : AgentComponentInvocationAnchorKind.Timestamp,
    anchorValue: providerToolUseId
      ? row.id
      : timestampAnchorValue(row.created_at, timestampOrdinal),
    providerToolUseId,
    succeeded: storedToolResultSucceeded(classified.kind, data, harness),
    gitBranch: null,
    repositoryFullName,
    ...(diffDelta ? { diffDelta } : {}),
    now,
  });
}

function dedupeCandidates(
  candidates: AgentComponentInvocationCandidate[]
): AgentComponentInvocationCandidate[] {
  const byId = new Map<string, AgentComponentInvocationCandidate>();
  for (const candidate of candidates) {
    if (!byId.has(candidate.externalInvocationId)) {
      byId.set(candidate.externalInvocationId, candidate);
    }
  }
  const deduped = [...byId.values()];
  for (const [sequence, candidate] of deduped.entries()) {
    candidate.sequence = sequence;
  }
  return deduped;
}

function timestampAnchorValue(timestamp: string, ordinal: number): string {
  return JSON.stringify({ timestamp, ordinal });
}

function storedTimelineMessageCounts(
  metadata: string | null
): Map<string, number> {
  const counts = new Map<string, number>();
  const messages = parseRecord(metadata)?.messages;
  if (!Array.isArray(messages)) {
    return counts;
  }
  for (const value of messages) {
    const message = asRecord(value);
    const timestamp = stringValue(message?.timestamp);
    if (
      !(
        timestamp &&
        (message?.role === "human" || message?.role === "assistant")
      )
    ) {
      continue;
    }
    counts.set(timestamp, (counts.get(timestamp) ?? 0) + 1);
  }
  return counts;
}

function invocationEventAnchor({
  session,
  timestamp,
  providerId,
  timestampOrdinal,
  eventType,
  toolName,
}: {
  session: NormalizedSession;
  timestamp: string | null;
  providerId: string | null;
  timestampOrdinal: number | null;
  eventType: string;
  toolName: string;
}): Pick<AgentComponentInvocationCandidate, "anchorKind" | "anchorValue"> {
  if (!timestamp) {
    return {
      anchorKind: AgentComponentInvocationAnchorKind.Session,
      anchorValue: session.sessionId,
    };
  }
  if (providerId) {
    return {
      anchorKind: AgentComponentInvocationAnchorKind.Event,
      anchorValue: deterministicEventId(
        session.sessionId,
        eventType,
        timestamp,
        toolName,
        providerId
      ),
    };
  }
  if (timestampOrdinal !== null) {
    return {
      anchorKind: AgentComponentInvocationAnchorKind.Timestamp,
      anchorValue: timestampAnchorValue(timestamp, timestampOrdinal),
    };
  }
  return {
    anchorKind: AgentComponentInvocationAnchorKind.Session,
    anchorValue: session.sessionId,
  };
}

function toolTimestampOrdinal(
  session: NormalizedSession,
  toolUseIndex: number
): number {
  const timestamp = session.toolUses[toolUseIndex]?.timestamp;
  if (!timestamp) {
    return 0;
  }
  const precedingMessageCount = session.messages.filter(
    (message) =>
      message.timestamp === timestamp &&
      (message.role === "human" || message.role === "assistant")
  ).length;
  const precedingToolCount = session.toolUses
    .slice(0, toolUseIndex)
    .filter((toolUse) => toolUse.timestamp === timestamp).length;
  return precedingMessageCount + precedingToolCount;
}

function skillToolUseIndex(
  session: NormalizedSession,
  skillIndex: number
): number | null {
  let seenSkillCount = 0;
  for (const [toolUseIndex, toolUse] of session.toolUses.entries()) {
    if (!(toolUse.name === "Skill" && toolUse.skillName)) {
      continue;
    }
    if (seenSkillCount === skillIndex) {
      return toolUseIndex;
    }
    seenSkillCount += 1;
  }
  return null;
}

type StoredEventRow = {
  id: string;
  agent_id: string | null;
  tool_name: string;
  data: string | null;
  created_at: string;
};
