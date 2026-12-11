import { CLAUDE_DELEGATION_TOOLS } from "../delegation-tool-names";
import { stringValue, truncateText } from "../parser-utils";
import type { NormalizedSession, NormalizedSubagent } from "../types";

export const CLAUDE_DELEGATION_TASK_MAX_BYTES = 4096;

export const CLAUDE_DELEGATION_TYPE_MAX_CHARS = 8192;

export function boundedDelegationType(
  value: string | null | undefined
): string | null {
  if (value == null) {
    return null;
  }
  return value.length <= CLAUDE_DELEGATION_TYPE_MAX_CHARS ? value : null;
}

export const CLAUDE_DELEGATION_TOOL_NAMES: ReadonlySet<string> =
  CLAUDE_DELEGATION_TOOLS;

export type ClaudeDelegation = {
  toolUseId: string | null;
  agentId: string | null;
  type: string | null;
  task: string | null;
  description: string | null;
};

export function delegationFromToolUseResult(
  toolUseId: string | null,
  toolUseResult: unknown,
  input?: unknown
): ClaudeDelegation | null {
  if (!toolUseResult || typeof toolUseResult !== "object") {
    return null;
  }
  const tur = toolUseResult as Record<string, unknown>;
  const agentId = stringValue(tur.agentId);
  if (!agentId) {
    return null;
  }
  const inp =
    input && typeof input === "object"
      ? (input as Record<string, unknown>)
      : {};
  return {
    toolUseId,
    agentId,
    type: boundedDelegationType(
      stringValue(inp.subagent_type) ??
        stringValue(inp.agent_type) ??
        stringValue(tur.agentType)
    ),
    task: truncateText(
      stringValue(inp.prompt) ?? stringValue(tur.prompt),
      CLAUDE_DELEGATION_TASK_MAX_BYTES
    ),
    description: truncateText(stringValue(inp.description)),
  };
}

export function delegationsFromEntryToolUses(
  entry: Record<string, unknown>
): ClaudeDelegation[] {
  const message = entry.message;
  if (!message || typeof message !== "object") {
    return [];
  }
  const content = (message as Record<string, unknown>).content;
  if (!Array.isArray(content)) {
    return [];
  }
  const delegations: ClaudeDelegation[] = [];
  for (const rawBlock of content) {
    if (!rawBlock || typeof rawBlock !== "object") {
      continue;
    }
    const block = rawBlock as Record<string, unknown>;
    if (
      block.type !== "tool_use" ||
      typeof block.name !== "string" ||
      !CLAUDE_DELEGATION_TOOL_NAMES.has(block.name)
    ) {
      continue;
    }
    const input =
      block.input && typeof block.input === "object"
        ? (block.input as Record<string, unknown>)
        : {};
    delegations.push({
      toolUseId: stringValue(block.id),
      agentId: null,
      type: boundedDelegationType(
        stringValue(input.subagent_type) ?? stringValue(input.agent_type)
      ),
      task: truncateText(
        stringValue(input.prompt),
        CLAUDE_DELEGATION_TASK_MAX_BYTES
      ),
      description: truncateText(stringValue(input.description)),
    });
  }
  return delegations;
}

export function mergeDelegations(
  base: ClaudeDelegation,
  incoming: ClaudeDelegation
): ClaudeDelegation {
  return {
    toolUseId: base.toolUseId ?? incoming.toolUseId,
    agentId: base.agentId ?? incoming.agentId,
    type: base.type ?? incoming.type,
    task: base.task ?? incoming.task,
    description: base.description ?? incoming.description,
  };
}

export function toolResultIdFromEntry(
  entry: Record<string, unknown>
): string | null {
  const message = entry.message;
  if (!message || typeof message !== "object") {
    return null;
  }
  const content = (message as Record<string, unknown>).content;
  if (!Array.isArray(content)) {
    return null;
  }
  for (const rawBlock of content) {
    if (!rawBlock || typeof rawBlock !== "object") {
      continue;
    }
    const block = rawBlock as Record<string, unknown>;
    if (block.type === "tool_result") {
      return stringValue(block.tool_use_id);
    }
  }
  return null;
}

export function applyDelegationToSubagent(
  subagent: NormalizedSubagent,
  delegation: ClaudeDelegation
): void {
  if (delegation.type && subagent.type == null) {
    subagent.type = delegation.type;
  }
  if (delegation.task && subagent.task == null) {
    subagent.task = delegation.task;
  }
  const metadataAdditions: Record<string, unknown> = {};
  if (delegation.toolUseId && subagent.metadata?.spawnedByToolUseId == null) {
    metadataAdditions.spawnedByToolUseId = delegation.toolUseId;
  }
  if (delegation.description && subagent.metadata?.description == null) {
    metadataAdditions.description = delegation.description;
  }
  if (Object.keys(metadataAdditions).length > 0) {
    subagent.metadata = { ...subagent.metadata, ...metadataAdditions };
  }
}

export function buildDelegationToolUseIndex(
  session: NormalizedSession
): Map<string, { input?: unknown }> {
  const index = new Map<string, { input?: unknown }>();
  const addAll = (toolUses: NormalizedSession["toolUses"]): void => {
    for (const toolUse of toolUses) {
      if (
        typeof toolUse.id === "string" &&
        CLAUDE_DELEGATION_TOOL_NAMES.has(toolUse.name)
      ) {
        index.set(toolUse.id, toolUse);
      }
    }
  };
  addAll(session.toolUses);
  for (const subagent of session.subagents ?? []) {
    addAll(subagent.toolUses ?? []);
  }
  return index;
}
