import { DELEGATION_TOOL_NAMES as HARNESS_DELEGATION_TOOL_NAMES } from "@repo/lib/harness/delegation-tool-names";
import type {
  NormalizedSession,
  NormalizedSubagent,
  NormalizedToolUse,
} from "../collectors/types.js";
import { strOf } from "./db-helpers.js";

export const DELEGATION_TOOL_NAMES: ReadonlySet<string> =
  HARNESS_DELEGATION_TOOL_NAMES;

export function delegationClaimKey(toolUse: NormalizedToolUse): string | null {
  return toolUse.providerToolUseId ?? toolUse.id ?? null;
}

export type SubagentDedupIndex = {
  parserAgentIdBySpawnToolUseId: ReadonlyMap<string, string>;
  parserSubagentIdBySpawnToolUseId: ReadonlyMap<string, string>;
  spawnToolUseBySubagentId: ReadonlyMap<string, NormalizedToolUse>;
  ambiguousClaimSubagentIds: ReadonlySet<string>;
};

function indexDelegationToolUses(
  session: NormalizedSession,
  parserSubagents: readonly NormalizedSubagent[]
): Map<string, NormalizedToolUse> {
  const byId = new Map<string, NormalizedToolUse>();
  const collided = new Set<string>();
  const register = (key: string, toolUse: NormalizedToolUse): void => {
    if (collided.has(key)) {
      return;
    }
    const existing = byId.get(key);
    if (existing && !isSameDelegation(existing, toolUse)) {
      byId.delete(key);
      collided.add(key);
      return;
    }
    byId.set(key, toolUse);
  };
  const addAll = (toolUses: readonly NormalizedToolUse[] | undefined): void => {
    for (const tu of toolUses ?? []) {
      if (!DELEGATION_TOOL_NAMES.has(tu.name)) {
        continue;
      }
      if (tu.id) {
        register(tu.id, tu);
      }
      if (tu.providerToolUseId) {
        register(tu.providerToolUseId, tu);
      }
    }
  };
  addAll(session.toolUses);
  for (const subagent of parserSubagents) {
    addAll(subagent.toolUses);
  }
  return byId;
}

export function buildSubagentDedupIndex(
  session: NormalizedSession,
  parserSubagents: readonly NormalizedSubagent[],
  subagentIdByNormalizedId: ReadonlyMap<string, string>
): SubagentDedupIndex {
  const delegationToolUseById = indexDelegationToolUses(
    session,
    parserSubagents
  );
  const { claimKeyBySubagentId, claimantsByClaimKey } = tallySpawnClaims(
    parserSubagents,
    delegationToolUseById
  );
  const ambiguousClaimSubagentIds =
    collectAmbiguousClaimants(claimantsByClaimKey);
  const parserAgentIdBySpawnToolUseId = new Map<string, string>();
  const parserSubagentIdBySpawnToolUseId = new Map<string, string>();
  const spawnToolUseBySubagentId = new Map<string, NormalizedToolUse>();
  for (const subagent of parserSubagents) {
    const agentId = subagentIdByNormalizedId.get(subagent.id);
    const claimKey = claimKeyBySubagentId.get(subagent.id);
    if (!(agentId && claimKey)) {
      continue;
    }
    if (claimantsByClaimKey.get(claimKey)?.length !== 1) {
      continue;
    }
    parserAgentIdBySpawnToolUseId.set(claimKey, agentId);
    parserSubagentIdBySpawnToolUseId.set(claimKey, subagent.id);
    const spawnToolUse = delegationToolUseById.get(claimKey);
    if (spawnToolUse) {
      spawnToolUseBySubagentId.set(subagent.id, spawnToolUse);
    }
  }
  return {
    parserAgentIdBySpawnToolUseId,
    parserSubagentIdBySpawnToolUseId,
    spawnToolUseBySubagentId,
    ambiguousClaimSubagentIds,
  };
}

function tallySpawnClaims(
  parserSubagents: readonly NormalizedSubagent[],
  delegationToolUseById: ReadonlyMap<string, NormalizedToolUse>
): {
  claimKeyBySubagentId: ReadonlyMap<string, string>;
  claimantsByClaimKey: ReadonlyMap<string, string[]>;
} {
  const claimKeyBySubagentId = new Map<string, string>();
  const claimantsByClaimKey = new Map<string, string[]>();
  for (const subagent of parserSubagents) {
    const spawnedByToolUseId = strOf(subagent.metadata?.spawnedByToolUseId);
    if (!spawnedByToolUseId) {
      continue;
    }
    const spawnToolUse = delegationToolUseById.get(spawnedByToolUseId);
    const claimKey = spawnToolUse
      ? (delegationClaimKey(spawnToolUse) ?? spawnedByToolUseId)
      : spawnedByToolUseId;
    claimKeyBySubagentId.set(subagent.id, claimKey);
    const claimants = claimantsByClaimKey.get(claimKey);
    if (claimants) {
      claimants.push(subagent.id);
    } else {
      claimantsByClaimKey.set(claimKey, [subagent.id]);
    }
  }
  return { claimKeyBySubagentId, claimantsByClaimKey };
}

function isSameDelegation(a: NormalizedToolUse, b: NormalizedToolUse): boolean {
  return (
    a === b || (a.id === b.id && a.providerToolUseId === b.providerToolUseId)
  );
}

function collectAmbiguousClaimants(
  claimantsByClaimKey: ReadonlyMap<string, string[]>
): ReadonlySet<string> {
  const ambiguous = new Set<string>();
  for (const claimants of claimantsByClaimKey.values()) {
    if (claimants.length > 1) {
      for (const subagentId of claimants) {
        ambiguous.add(subagentId);
      }
    }
  }
  return ambiguous;
}
