import { readFileSync } from "node:fs";
import { basename } from "node:path";
import {
  applyDelegationToSubagent,
  boundedDelegationType,
  buildDelegationToolUseIndex,
  CLAUDE_DELEGATION_TASK_MAX_BYTES,
  type ClaudeDelegation,
  mergeDelegations,
} from "@repo/lib/harness/claude/parse-claude-delegations";
import { normalizeSidechainSubagentId } from "@repo/lib/harness/claude/parse-claude-subagents";
import {
  asRecord,
  stringValue,
  truncateText,
} from "@repo/lib/harness/parser-utils";
import type {
  NormalizedSession,
  NormalizedSubagent,
} from "@repo/lib/harness/types";

export type SidecarSubagentPending = {
  subagent: NormalizedSubagent;
  subFile: string;
  attributionAgent: string | null;
};

type SubagentMeta = {
  agentType: string | null;
  description: string | null;
  toolUseId: string | null;
};

const SUBAGENT_TRANSCRIPT_EXT = ".jsonl";
const SUBAGENT_META_EXT = ".meta.json";

function readSubagentMeta(subFile: string): SubagentMeta | null {
  const metaPath = subagentMetaPathFor(subFile);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(metaPath, "utf8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") {
    return null;
  }
  const meta = parsed as Record<string, unknown>;
  return {
    agentType: stringValue(meta.agentType),
    description: stringValue(meta.description),
    toolUseId: stringValue(meta.toolUseId),
  };
}

export function enrichSidecarSubagents(
  session: NormalizedSession,
  pending: readonly SidecarSubagentPending[],
  delegations: readonly ClaudeDelegation[]
): void {
  if (pending.length === 0) {
    return;
  }
  const toolUseIndex = buildDelegationToolUseIndex(session);
  const byToolUseId = new Map<string, ClaudeDelegation>();
  const byAgentId = new Map<string, ClaudeDelegation>();
  for (const delegation of delegations) {
    if (delegation.toolUseId) {
      const existing = byToolUseId.get(delegation.toolUseId);
      byToolUseId.set(
        delegation.toolUseId,
        existing ? mergeDelegations(existing, delegation) : delegation
      );
    }
    if (delegation.agentId) {
      const childId = normalizeSidechainSubagentId(
        delegation.agentId,
        delegation.agentId
      );
      const existing = byAgentId.get(childId);
      byAgentId.set(
        childId,
        existing ? mergeDelegations(existing, delegation) : delegation
      );
    }
  }
  for (const { subagent, subFile, attributionAgent } of pending) {
    const meta = readSubagentMeta(subFile);
    const providerAgentId = basename(subFile, SUBAGENT_TRANSCRIPT_EXT);
    const byChild = byAgentId.get(providerAgentId);
    const toolUseId = meta?.toolUseId ?? byChild?.toolUseId ?? null;
    const byCall = toolUseId ? byToolUseId.get(toolUseId) : undefined;
    const input = asRecord(toolUseIndex.get(toolUseId ?? "")?.input);
    applyDelegationToSubagent(subagent, {
      toolUseId,
      agentId: null,
      type: boundedDelegationType(
        meta?.agentType ??
          stringValue(input.subagent_type) ??
          stringValue(input.agent_type) ??
          byCall?.type ??
          byChild?.type ??
          attributionAgent
      ),
      task:
        truncateText(
          stringValue(input.prompt),
          CLAUDE_DELEGATION_TASK_MAX_BYTES
        ) ??
        byCall?.task ??
        byChild?.task ??
        null,
      description:
        meta?.description ??
        truncateText(stringValue(input.description)) ??
        byCall?.description ??
        byChild?.description ??
        null,
    });
  }
}

export function subagentMetaPathFor(subFile: string): string {
  return subFile.slice(0, -SUBAGENT_TRANSCRIPT_EXT.length) + SUBAGENT_META_EXT;
}

export function firstAttributionAgent(
  entries: readonly { entry: Record<string, unknown> }[]
): string | null {
  for (const { entry } of entries) {
    const agent = stringValue(entry.attributionAgent);
    if (agent != null) {
      return agent;
    }
  }
  return null;
}
