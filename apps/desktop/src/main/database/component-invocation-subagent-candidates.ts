import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import { UNATTRIBUTED_SUBAGENT_ID } from "@repo/lib/harness/claude/parse-claude-subagents";
import type {
  NormalizedComponentUsage,
  NormalizedSubagent,
  NormalizedTokenRecord,
  NormalizedToolUse,
} from "@repo/lib/harness/types";
import type { ToolCandidateContext } from "./component-invocation-candidate-context.js";
import { withCandidateFootprint } from "./component-invocation-footprint-sources.js";
import { asRecord, stringValue } from "./component-invocation-json.js";
import type { MarkdownCandidateFn } from "./component-invocation-markdown-candidate.js";
import type { AgentComponentInvocationCandidate } from "./component-invocation-row-writer.js";
import { delegationClaimKey } from "./subagent-dedup.js";
import { pairDelegationsWithSubagents } from "./subagent-spawn-matching.js";

export function parserSubagentCandidates(
  context: ToolCandidateContext,
  markdownCandidate: MarkdownCandidateFn,
  representedSubagentIds: ReadonlySet<string>
): AgentComponentInvocationCandidate[] {
  const { session, mainAgentId, now } = context;
  const candidates: AgentComponentInvocationCandidate[] = [];
  for (const [index, subagent] of (session.subagents ?? []).entries()) {
    if (
      representedSubagentIds.has(subagent.id) ||
      subagent.id === UNATTRIBUTED_SUBAGENT_ID
    ) {
      continue;
    }
    candidates.push(
      parserSubagentCandidate(
        context,
        markdownCandidate,
        subagent,
        index,
        mainAgentId,
        now
      )
    );
  }
  return candidates;
}

function parserSubagentCandidate(
  context: ToolCandidateContext,
  markdownCandidate: MarkdownCandidateFn,
  subagent: NormalizedSubagent,
  index: number,
  mainAgentId: string,
  now: string
): AgentComponentInvocationCandidate {
  const { session } = context;
  const externalInvocationId = `subagent:${subagent.id}`;
  const agentId = context.parserAgentIdById.get(subagent.id) ?? null;
  const parent = resolvedInvocationParent(context, subagent.id, mainAgentId);
  return markdownCandidate({
    session,
    mainAgentId,
    externalInvocationId,
    externalSourceId: subagent.nativeSubagentId ?? subagent.id,
    providerToolUseId: null,
    childSessionId: subagent.childSessionId ?? null,
    componentKind: AgentComponentInvocationKind.Subagent,
    componentKey: subagent.normalizedName ?? subagent.type ?? "general-purpose",
    rawName: subagent.rawName ?? subagent.type ?? subagent.name,
    normalizedName:
      subagent.normalizedName ?? subagent.type ?? "general-purpose",
    invokedAt: subagent.startedAt ?? null,
    sourceOrder: 350_000 + index,
    agentId,
    parentAgentId: parent.parentAgentId,
    relationship: subagent.childSessionId
      ? AgentComponentInvocationRelationship.ChildSession
      : AgentComponentInvocationRelationship.Direct,
    anchorKind: agentId
      ? AgentComponentInvocationAnchorKind.Agent
      : AgentComponentInvocationAnchorKind.Session,
    anchorValue: agentId ?? session.sessionId,
    snapshot: subagent.definitionSnapshot,
    ...subagentUsage(context, subagent.id),
    focusedEvidence: context.evidenceByInvocationId.get(externalInvocationId),
    externalAgentId: subagent.nativeSubagentId ?? subagent.id,
    transcriptFileId: subagent.id,
    parentExternalInvocationId: parent.parentExternalInvocationId,
    now,
  });
}

function subagentUsage(
  context: ToolCandidateContext,
  subagentId: string | undefined
): {
  usage?: NormalizedComponentUsage;
  usageRecords?: readonly NormalizedTokenRecord[];
} {
  if (subagentId === undefined) {
    return {};
  }
  const usage = context.subagentUsageById.get(subagentId);
  if (!usage) {
    return {};
  }
  const usageRecords = context.subagentTokenRecordsById.get(subagentId);
  return usageRecords ? { usage, usageRecords } : { usage };
}

export function spawnedSubagentCandidates(
  context: ToolCandidateContext,
  markdownCandidate: MarkdownCandidateFn
): {
  candidates: AgentComponentInvocationCandidate[];
  representedSubagentIds: Set<string>;
} {
  const { session, mainAgentId, now } = context;
  const { pairs, representedSubagentIds } = pairDelegationsWithSubagents(
    session,
    context.parserAgentIdById
  );
  const candidates = pairs.map(({ index, toolUse, parserSubagent }) =>
    spawnedSubagentCandidate(
      context,
      markdownCandidate,
      toolUse,
      index,
      parserSubagent,
      mainAgentId,
      now
    )
  );
  return { candidates, representedSubagentIds };
}

function spawnedSubagentCandidate(
  context: ToolCandidateContext,
  markdownCandidate: MarkdownCandidateFn,
  toolUse: NormalizedToolUse,
  index: number,
  parserSubagent: NormalizedSubagent | null,
  mainAgentId: string,
  now: string
): AgentComponentInvocationCandidate {
  const { session } = context;
  const providerId = delegationClaimKey(toolUse);
  const parent = resolvedInvocationParent(
    context,
    parserSubagent?.id ?? null,
    mainAgentId
  );
  const externalInvocationId = parserSubagent
    ? `subagent:${parserSubagent.id}`
    : `subagent:${providerId ?? `${index}:${toolUse.timestamp ?? "unknown"}`}`;
  const input = asRecord(toolUse.input);
  const rawName =
    parserSubagent?.rawName ??
    stringValue(input?.subagent_type) ??
    stringValue(input?.agent_type) ??
    parserSubagent?.type ??
    "general-purpose";
  const normalizedName =
    parserSubagent?.normalizedName ?? parserSubagent?.type ?? rawName;
  const agentId = parserSubagent
    ? (context.parserAgentIdById.get(parserSubagent.id) ?? null)
    : `${session.sessionId}-sub-${toolUse.id ?? index}`;
  return markdownCandidate({
    session,
    mainAgentId,
    externalInvocationId,
    externalSourceId: parserSubagent?.nativeSubagentId ?? providerId ?? null,
    providerToolUseId: providerId,
    childSessionId: parserSubagent?.childSessionId ?? null,
    componentKind: AgentComponentInvocationKind.Subagent,
    componentKey: normalizedName,
    rawName,
    normalizedName,
    invokedAt: parserSubagent?.startedAt ?? toolUse.timestamp,
    sourceOrder: 300_000 + index,
    agentId,
    parentAgentId: parent.parentAgentId,
    relationship: parserSubagent?.childSessionId
      ? AgentComponentInvocationRelationship.ChildSession
      : AgentComponentInvocationRelationship.Direct,
    anchorKind: agentId
      ? AgentComponentInvocationAnchorKind.Agent
      : AgentComponentInvocationAnchorKind.Session,
    anchorValue: agentId ?? session.sessionId,
    snapshot: parserSubagent?.definitionSnapshot ?? toolUse.definitionSnapshot,
    ...withCandidateFootprint(toolUse.outputFootprintTokens),
    ...subagentUsage(context, parserSubagent?.id),
    focusedEvidence: context.evidenceByInvocationId.get(externalInvocationId),
    externalAgentId:
      parserSubagent?.nativeSubagentId ?? parserSubagent?.id ?? providerId,
    transcriptFileId: parserSubagent?.id ?? null,
    parentExternalInvocationId: parent.parentExternalInvocationId,
    now,
  });
}

function resolvedInvocationParent(
  context: ToolCandidateContext,
  subagentId: string | null,
  mainAgentId: string
): { parentAgentId: string; parentExternalInvocationId: string | null } {
  const parentSubagentId = subagentId
    ? (context.subagentAncestryById.get(subagentId)?.parentSubagentId ?? null)
    : null;
  if (!parentSubagentId) {
    return { parentAgentId: mainAgentId, parentExternalInvocationId: null };
  }
  return {
    parentAgentId:
      context.parserAgentIdById.get(parentSubagentId) ?? mainAgentId,
    parentExternalInvocationId: `subagent:${parentSubagentId}`,
  };
}
