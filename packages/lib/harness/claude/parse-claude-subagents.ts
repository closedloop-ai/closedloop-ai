import { stringValue } from "../parser-utils";
import type { NormalizedSubagent } from "../types";

const CLAUDE_SUBAGENT_FILE_PREFIX_RE = /^agent-/;

export function createSidecarSubagent(
  nativeSubagentId: string,
  timestamp: string | null
): NormalizedSubagent {
  return {
    id: nativeSubagentId,
    parentId: null,
    name: `Claude subagent ${nativeSubagentId
      .replace(CLAUDE_SUBAGENT_FILE_PREFIX_RE, "")
      .slice(0, 8)}`,
    startedAt: timestamp,
    endedAt: timestamp,
    status: "completed",
    nativeSubagentId,
    toolUses: [],
  };
}

export const UNATTRIBUTED_SUBAGENT_ID = "unattributed-subagent";

export function normalizeSidechainSubagentId(
  nativeId: string,
  providerAgentId: string | null
): string {
  if (!providerAgentId) {
    return nativeId;
  }
  return providerAgentId.startsWith("agent-")
    ? providerAgentId
    : `agent-${providerAgentId}`;
}

export function deriveSidechainSubagentId(
  entry: Record<string, unknown>
): string | undefined {
  if (entry.isSidechain !== true) {
    return undefined;
  }
  const providerAgentId = stringValue(entry.agentId);
  const nativeId =
    providerAgentId ??
    stringValue(entry.uuid) ??
    stringValue(entry.parentUuid) ??
    stringValue(entry.sessionId);
  if (!nativeId) {
    return UNATTRIBUTED_SUBAGENT_ID;
  }
  return normalizeSidechainSubagentId(nativeId, providerAgentId);
}
