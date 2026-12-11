import type {
  NormalizedSession,
  NormalizedSubagent,
  NormalizedToolUse,
} from "../collectors/types.js";
import {
  buildSubagentDedupIndex,
  DELEGATION_TOOL_NAMES,
  type SubagentDedupIndex,
} from "./subagent-dedup.js";

export const SubagentParentSource = {
  SpawnToolUse: "spawn_tool_use",
  ParentUuid: "parent_uuid",
  NoEvidence: "no_evidence",
  UnresolvableSpawnClaim: "unresolvable_spawn_claim",
  AmbiguousSpawnClaim: "ambiguous_spawn_claim",
  SelfParent: "self_parent",
  CyclicAncestry: "cyclic_ancestry",
} as const;
export type SubagentParentSource =
  (typeof SubagentParentSource)[keyof typeof SubagentParentSource];

export type SubagentAncestry = {
  parentSubagentId: string | null | undefined;
  parentSource: SubagentParentSource;
  depth: number | undefined;
  chain: readonly (string | null)[];
};

export type SubagentAncestryCounts = {
  subagents: number;
  resolvedToSubagent: number;
  resolvedToMain: number;
  resolvedParentUnknownDepth: number;
  noEvidence: number;
  unresolvableSpawnClaim: number;
  ambiguousSpawnClaim: number;
  selfParent: number;
  cyclicAncestry: number;
};

export type SubagentAncestryIndex = {
  bySubagentId: ReadonlyMap<string, SubagentAncestry>;
  counts: SubagentAncestryCounts;
  maxDepth: number;
};

function buildDelegationOwnerIndex(
  session: NormalizedSession,
  parserSubagents: readonly NormalizedSubagent[]
): Map<NormalizedToolUse, string | null> {
  const owners = new Map<NormalizedToolUse, string | null>();
  for (const toolUse of session.toolUses ?? []) {
    if (DELEGATION_TOOL_NAMES.has(toolUse.name)) {
      owners.set(toolUse, toolUse.subagentId ?? null);
    }
  }
  for (const subagent of parserSubagents) {
    for (const toolUse of subagent.toolUses ?? []) {
      if (DELEGATION_TOOL_NAMES.has(toolUse.name)) {
        owners.set(toolUse, subagent.id);
      }
    }
  }
  return owners;
}

type ResolvedEdge = {
  parentSubagentId: string | null | undefined;
  parentSource: SubagentParentSource;
};

function edgeFromSpawnToolUse(
  subagent: NormalizedSubagent,
  spawnToolUse: NormalizedToolUse,
  owners: ReadonlyMap<NormalizedToolUse, string | null>,
  knownSubagentIds: ReadonlySet<string>
): ResolvedEdge | null {
  if (!owners.has(spawnToolUse)) {
    return null;
  }
  const owner = owners.get(spawnToolUse) ?? null;
  if (owner === null) {
    return {
      parentSubagentId: null,
      parentSource: SubagentParentSource.SpawnToolUse,
    };
  }
  if (owner === subagent.id) {
    return {
      parentSubagentId: undefined,
      parentSource: SubagentParentSource.SelfParent,
    };
  }
  if (!knownSubagentIds.has(owner)) {
    return null;
  }
  return {
    parentSubagentId: owner,
    parentSource: SubagentParentSource.SpawnToolUse,
  };
}

function edgeFromParentUuid(
  subagent: NormalizedSubagent,
  knownSubagentIds: ReadonlySet<string>
): ResolvedEdge | null {
  const parentId = subagent.parentId;
  if (!(parentId && knownSubagentIds.has(parentId))) {
    return null;
  }
  if (parentId === subagent.id) {
    return {
      parentSubagentId: undefined,
      parentSource: SubagentParentSource.SelfParent,
    };
  }
  return {
    parentSubagentId: parentId,
    parentSource: SubagentParentSource.ParentUuid,
  };
}

function resolveEdge(
  subagent: NormalizedSubagent,
  dedup: SubagentDedupIndex,
  owners: ReadonlyMap<NormalizedToolUse, string | null>,
  knownSubagentIds: ReadonlySet<string>
): ResolvedEdge {
  if (dedup.ambiguousClaimSubagentIds.has(subagent.id)) {
    return {
      parentSubagentId: undefined,
      parentSource: SubagentParentSource.AmbiguousSpawnClaim,
    };
  }
  const spawnToolUse = dedup.spawnToolUseBySubagentId.get(subagent.id);
  if (spawnToolUse) {
    const resolved = edgeFromSpawnToolUse(
      subagent,
      spawnToolUse,
      owners,
      knownSubagentIds
    );
    if (resolved) {
      return resolved;
    }
  }
  const viaParentUuid = edgeFromParentUuid(subagent, knownSubagentIds);
  if (viaParentUuid) {
    return viaParentUuid;
  }
  const claimed = spawnClaimPresent(subagent);
  return {
    parentSubagentId: undefined,
    parentSource: claimed
      ? SubagentParentSource.UnresolvableSpawnClaim
      : SubagentParentSource.NoEvidence,
  };
}

function spawnClaimPresent(subagent: NormalizedSubagent): boolean {
  const claim = subagent.metadata?.spawnedByToolUseId;
  return typeof claim === "string" && claim.length > 0;
}

type WalkOutcome =
  | { status: "root"; depth: number; chain: (string | null)[] }
  | { status: "unknownAncestor" }
  | { status: "cycle" };

function walkChain(
  subagentId: string,
  edges: ReadonlyMap<string, ResolvedEdge>
): WalkOutcome {
  const chain: (string | null)[] = [];
  const seen = new Set<string>([subagentId]);
  let current = subagentId;
  for (;;) {
    const edge = edges.get(current);
    if (!edge || edge.parentSubagentId === undefined) {
      return { status: "unknownAncestor" };
    }
    if (edge.parentSubagentId === null) {
      chain.push(null);
      return { status: "root", depth: chain.length, chain };
    }
    if (seen.has(edge.parentSubagentId)) {
      return { status: "cycle" };
    }
    seen.add(edge.parentSubagentId);
    chain.push(edge.parentSubagentId);
    current = edge.parentSubagentId;
  }
}

function emptyCounts(subagents: number): SubagentAncestryCounts {
  return {
    subagents,
    resolvedToSubagent: 0,
    resolvedToMain: 0,
    resolvedParentUnknownDepth: 0,
    noEvidence: 0,
    unresolvableSpawnClaim: 0,
    ambiguousSpawnClaim: 0,
    selfParent: 0,
    cyclicAncestry: 0,
  };
}

const UNRESOLVED_COUNT_KEY: Record<
  SubagentParentSource,
  keyof SubagentAncestryCounts | null
> = {
  [SubagentParentSource.SpawnToolUse]: null,
  [SubagentParentSource.ParentUuid]: null,
  [SubagentParentSource.NoEvidence]: "noEvidence",
  [SubagentParentSource.UnresolvableSpawnClaim]: "unresolvableSpawnClaim",
  [SubagentParentSource.AmbiguousSpawnClaim]: "ambiguousSpawnClaim",
  [SubagentParentSource.SelfParent]: "selfParent",
  [SubagentParentSource.CyclicAncestry]: "cyclicAncestry",
};

export function buildSubagentAncestryIndex(
  session: NormalizedSession,
  subagentIdByNormalizedId: ReadonlyMap<string, string>,
  dedupIndex?: SubagentDedupIndex
): SubagentAncestryIndex {
  const parserSubagents = session.subagents ?? [];
  const counts = emptyCounts(parserSubagents.length);
  const bySubagentId = new Map<string, SubagentAncestry>();
  if (parserSubagents.length === 0) {
    return { bySubagentId, counts, maxDepth: 0 };
  }
  const dedup =
    dedupIndex ??
    buildSubagentDedupIndex(session, parserSubagents, subagentIdByNormalizedId);
  const owners = buildDelegationOwnerIndex(session, parserSubagents);
  const knownSubagentIds = new Set(parserSubagents.map((s) => s.id));
  const edges = new Map<string, ResolvedEdge>();
  for (const subagent of parserSubagents) {
    edges.set(
      subagent.id,
      resolveEdge(subagent, dedup, owners, knownSubagentIds)
    );
  }
  let maxDepth = 0;
  for (const subagent of parserSubagents) {
    const ancestry = ancestryFromEdges(subagent.id, edges);
    bySubagentId.set(subagent.id, ancestry);
    tallyAncestry(ancestry, counts);
    maxDepth = Math.max(maxDepth, ancestry.depth ?? 0);
  }
  return { bySubagentId, counts, maxDepth };
}

function ancestryFromEdges(
  subagentId: string,
  edges: ReadonlyMap<string, ResolvedEdge>
): SubagentAncestry {
  const edge = edges.get(subagentId);
  if (!edge || edge.parentSubagentId === undefined) {
    return {
      parentSubagentId: undefined,
      parentSource: edge?.parentSource ?? SubagentParentSource.NoEvidence,
      depth: undefined,
      chain: [],
    };
  }
  const walked = walkChain(subagentId, edges);
  if (walked.status === "cycle") {
    return {
      parentSubagentId: undefined,
      parentSource: SubagentParentSource.CyclicAncestry,
      depth: undefined,
      chain: [],
    };
  }
  return {
    parentSubagentId: edge.parentSubagentId,
    parentSource: edge.parentSource,
    depth: walked.status === "root" ? walked.depth : undefined,
    chain: walked.status === "root" ? walked.chain : [],
  };
}

function tallyAncestry(
  ancestry: SubagentAncestry,
  counts: SubagentAncestryCounts
): void {
  if (ancestry.parentSubagentId !== undefined) {
    if (ancestry.parentSubagentId === null) {
      counts.resolvedToMain++;
    } else {
      counts.resolvedToSubagent++;
    }
    if (ancestry.depth === undefined) {
      counts.resolvedParentUnknownDepth++;
    }
    return;
  }
  const countKey = UNRESOLVED_COUNT_KEY[ancestry.parentSource];
  if (countKey) {
    counts[countKey]++;
  }
}
