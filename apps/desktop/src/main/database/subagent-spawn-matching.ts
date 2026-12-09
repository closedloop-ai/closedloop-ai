import { UNATTRIBUTED_SUBAGENT_ID } from "@repo/lib/harness/claude/parse-claude-subagents";
import { asRecord, stringValue } from "@repo/lib/harness/parser-utils";
import type {
  NormalizedSession,
  NormalizedSubagent,
  NormalizedToolUse,
} from "@repo/lib/harness/types";
import {
  buildSubagentDedupIndex,
  DELEGATION_TOOL_NAMES,
  delegationClaimKey,
} from "./subagent-dedup.js";

export function matchSpawnedSubagent(
  toolUse: NormalizedToolUse,
  subagents: readonly NormalizedSubagent[],
  represented: ReadonlySet<string>,
  ambiguousClaimants: ReadonlySet<string> = new Set<string>()
): NormalizedSubagent | null {
  const providerId = delegationClaimKey(toolUse);
  const input = asRecord(toolUse.input);
  const type =
    stringValue(input?.subagent_type) ?? stringValue(input?.agent_type);
  const eligible =
    ambiguousClaimants.size === 0
      ? subagents
      : subagents.filter((candidate) => !ambiguousClaimants.has(candidate.id));
  const spawnClaimants =
    providerId == null
      ? []
      : eligible.filter(
          (candidate) =>
            asRecord(candidate.metadata)?.spawnedByToolUseId === providerId
        );
  if (spawnClaimants.length === 1 && !represented.has(spawnClaimants[0].id)) {
    return spawnClaimants[0];
  }
  const exact = eligible.find(
    (candidate) =>
      !represented.has(candidate.id) &&
      providerId != null &&
      (candidate.id === providerId || candidate.nativeSubagentId === providerId)
  );
  if (exact) {
    return exact;
  }
  return (
    eligible.find(
      (candidate) =>
        !represented.has(candidate.id) &&
        candidate.startedAt === toolUse.timestamp &&
        (type == null || candidate.type === type)
    ) ??
    eligible.find(
      (candidate) =>
        !represented.has(candidate.id) &&
        type != null &&
        candidate.type === type
    ) ??
    null
  );
}

export type PairedDelegation = {
  index: number;
  toolUse: NormalizedToolUse;
  parserSubagent: NormalizedSubagent | null;
};

export function pairDelegationsWithSubagents(
  session: NormalizedSession,
  parserAgentIdById: ReadonlyMap<string, string>
): { pairs: PairedDelegation[]; representedSubagentIds: Set<string> } {
  const subagents = (session.subagents ?? []).filter(
    (subagent) => subagent.id !== UNATTRIBUTED_SUBAGENT_ID
  );
  const delegations = [...(session.toolUses ?? []).entries()].filter(
    ([, toolUse]) => DELEGATION_TOOL_NAMES.has(toolUse.name)
  );
  const { parserSubagentIdBySpawnToolUseId, ambiguousClaimSubagentIds } =
    buildSubagentDedupIndex(session, subagents, parserAgentIdById);
  const subagentById = new Map<string, NormalizedSubagent>(
    subagents.map((subagent) => [subagent.id, subagent])
  );
  const representedSubagentIds = new Set<string>();
  const exactClaimByIndex = new Map<number, NormalizedSubagent>();
  for (const [index, toolUse] of delegations) {
    const claimKey = delegationClaimKey(toolUse);
    const claimedSubagentId = claimKey
      ? parserSubagentIdBySpawnToolUseId.get(claimKey)
      : undefined;
    const claimant = claimedSubagentId
      ? subagentById.get(claimedSubagentId)
      : undefined;
    if (claimant && !representedSubagentIds.has(claimant.id)) {
      exactClaimByIndex.set(index, claimant);
      representedSubagentIds.add(claimant.id);
    }
  }
  const pairs: PairedDelegation[] = [];
  for (const [index, toolUse] of delegations) {
    const parserSubagent =
      exactClaimByIndex.get(index) ??
      matchSpawnedSubagent(
        toolUse,
        subagents,
        representedSubagentIds,
        ambiguousClaimSubagentIds
      );
    if (parserSubagent) {
      representedSubagentIds.add(parserSubagent.id);
    }
    pairs.push({ index, toolUse, parserSubagent });
  }
  return { pairs, representedSubagentIds };
}
