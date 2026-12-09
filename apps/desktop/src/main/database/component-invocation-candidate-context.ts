import { AgentComponentInvocationRelationship } from "@repo/api/src/types/agent-component-invocation";
import {
  foldSubagentTokenRecords,
  groupSubagentTokenRecords,
} from "@repo/lib/harness/component-usage";
import type {
  Harness,
  NormalizedComponentUsage,
  NormalizedInvocationDefinitionEvidence,
  NormalizedSession,
  NormalizedTokenRecord,
  NormalizedToolUse,
} from "@repo/lib/harness/types";
import { effectiveParsePolicy } from "../parse-policy/effective-parse-policy.js";
import type { ParsePolicy } from "../parse-policy/parse-policy.js";
import { sanitizeSubagentIdSegment } from "./import-metadata-builders.js";
import {
  buildSubagentAncestryIndex,
  type SubagentAncestry,
} from "./subagent-ancestry.js";

export type ToolCandidateContext = {
  session: NormalizedSession;
  mainAgentId: string;
  parserAgentIdById: ReadonlyMap<string, string>;
  externalAgentIdById: ReadonlyMap<string, string>;
  evidenceByInvocationId: ReadonlyMap<
    string,
    NormalizedInvocationDefinitionEvidence
  >;
  subagentUsageById: ReadonlyMap<string, NormalizedComponentUsage>;
  subagentTokenRecordsById: ReadonlyMap<
    string,
    readonly NormalizedTokenRecord[]
  >;
  subagentAncestryById: ReadonlyMap<string, SubagentAncestry>;
  now: string;
  harness: Harness | null;
  parsePolicy: ParsePolicy;
};

export function buildToolCandidateContext(
  session: NormalizedSession,
  mainAgentId: string,
  now: string,
  harness: Harness | null,
  parsePolicy: ParsePolicy = effectiveParsePolicy()
): ToolCandidateContext {
  const parserSubagents = session.subagents ?? [];
  const subagentTokenRecordsById = groupSubagentTokenRecords(
    session.tokenSeries,
    session.tokenSeriesTruncation
  );
  const parserAgentIdById = new Map(
    parserSubagents.map((subagent) => [
      subagent.id,
      parserAgentId(session.sessionId, subagent.id),
    ])
  );
  return {
    session,
    mainAgentId,
    parserAgentIdById,
    externalAgentIdById: new Map(
      parserSubagents.map((subagent) => [
        subagent.id,
        subagent.nativeSubagentId ?? subagent.id,
      ])
    ),
    evidenceByInvocationId: new Map(
      (session.invocationDefinitionEvidence ?? []).map((entry) => [
        entry.invocationId,
        entry,
      ])
    ),
    subagentUsageById: foldSubagentTokenRecords(subagentTokenRecordsById),
    subagentTokenRecordsById,
    subagentAncestryById: buildSubagentAncestryIndex(session, parserAgentIdById)
      .bySubagentId,
    now,
    harness,
    parsePolicy,
  };
}

export function parserAgentId(sessionId: string, subagentId: string): string {
  return `${sessionId}-parser-sub-${sanitizeSubagentIdSegment(subagentId)}`;
}

export function agentIdForTool(
  toolUse: NormalizedToolUse,
  context: ToolCandidateContext
): string {
  return toolUse.subagentId == null
    ? context.mainAgentId
    : (context.parserAgentIdById.get(toolUse.subagentId) ??
        context.mainAgentId);
}

export function parentAgentIdForTool(
  toolUse: NormalizedToolUse,
  context: ToolCandidateContext
): string | null {
  return toolUse.subagentId == null
    ? null
    : parentAgentIdFor(
        context.session,
        toolUse.subagentId,
        context.mainAgentId
      );
}

export function parentAgentIdFor(
  session: NormalizedSession,
  subagentId: string,
  mainAgentId: string
): string {
  const subagent = (session.subagents ?? []).find(
    (candidate) => candidate.id === subagentId
  );
  return subagent?.parentId
    ? parserAgentId(session.sessionId, subagent.parentId)
    : mainAgentId;
}

export function relationshipForTool(toolUse: NormalizedToolUse): string {
  return toolUse.subagentId == null
    ? AgentComponentInvocationRelationship.Direct
    : AgentComponentInvocationRelationship.Associated;
}
