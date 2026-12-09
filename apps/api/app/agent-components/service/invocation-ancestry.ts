import "server-only";

import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import type { AgentComponentInvocationAncestry } from "@repo/api/src/types/agent-component-invocation-ancestry";
import {
  INVOCATION_ANCESTRY_MAX_HOPS,
  walkInvocationAncestry,
} from "@repo/api/src/types/agent-component-invocation-ancestry";
import type { withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";

type AncestryDb = Parameters<Parameters<typeof withDb>[0]>[0];

export type InvocationAncestrySeed = {
  id: string;
  generationId: string;
  externalInvocationId: string;
  componentKind: string;
  parentExternalInvocationId: string | null;
};

const PARENT_LOOKUP_SELECT = {
  generationId: true,
  externalInvocationId: true,
  parentExternalInvocationId: true,
} as const;

type ParentEdge = {
  generationId: string;
  externalInvocationId: string;
  parentExternalInvocationId: string | null;
};

type EdgeIndex = Map<string, Map<string, string | null>>;

const EMPTY_GENERATION_EDGES: ReadonlyMap<string, string | null> = new Map();

export async function loadInvocationAncestries(
  db: AncestryDb,
  rows: readonly InvocationAncestrySeed[]
): Promise<Map<string, AgentComponentInvocationAncestry>> {
  const seeds = rows.filter(isAncestryBearingSeed);
  if (seeds.length === 0) {
    return new Map();
  }
  try {
    return await resolveInvocationAncestries(db, seeds);
  } catch (error) {
    log.error("agent_component_invocation_ancestry_load_failed", {
      error: parseError(error),
      rowCount: seeds.length,
    });
    return new Map();
  }
}

async function resolveInvocationAncestries(
  db: AncestryDb,
  rows: readonly InvocationAncestrySeed[]
): Promise<Map<string, AgentComponentInvocationAncestry>> {
  const resolved = new Map<string, AgentComponentInvocationAncestry>();
  const edges: EdgeIndex = new Map();
  const attempted: EdgeIndex = new Map();
  for (const row of rows) {
    recordEdge(edges, row);
    recordEdge(attempted, row);
  }
  let frontier = pendingParents(rows, attempted);
  for (let hop = 0; hop < INVOCATION_ANCESTRY_MAX_HOPS; hop++) {
    if (frontier.length === 0) {
      break;
    }
    for (const wanted of frontier) {
      recordEdge(attempted, { ...wanted, parentExternalInvocationId: null });
    }
    const fetched = await db.agentComponentInvocation.findMany({
      where: {
        OR: frontier.map((wanted) => ({
          generationId: wanted.generationId,
          externalInvocationId: wanted.externalInvocationId,
        })),
      },
      select: PARENT_LOOKUP_SELECT,
    });
    for (const found of fetched) {
      recordEdge(edges, found);
    }
    frontier = pendingParents(fetched, attempted);
  }
  for (const row of rows) {
    const ancestry = walkInvocationAncestry(
      row.externalInvocationId,
      edges.get(row.generationId) ?? EMPTY_GENERATION_EDGES
    );
    if (ancestry) {
      resolved.set(row.id, ancestry);
    }
  }
  return resolved;
}

function recordEdge(index: EdgeIndex, edge: ParentEdge): void {
  const byInvocation = index.get(edge.generationId) ?? new Map();
  byInvocation.set(edge.externalInvocationId, edge.parentExternalInvocationId);
  index.set(edge.generationId, byInvocation);
}

function pendingParents(
  rows: readonly ParentEdge[],
  attempted: EdgeIndex
): { generationId: string; externalInvocationId: string }[] {
  const wanted: EdgeIndex = new Map();
  const ordered: { generationId: string; externalInvocationId: string }[] = [];
  for (const row of rows) {
    const parent = row.parentExternalInvocationId;
    if (parent === null) {
      continue;
    }
    if (
      attempted.get(row.generationId)?.has(parent) === true ||
      wanted.get(row.generationId)?.has(parent) === true
    ) {
      continue;
    }
    recordEdge(wanted, {
      generationId: row.generationId,
      externalInvocationId: parent,
      parentExternalInvocationId: null,
    });
    ordered.push({
      generationId: row.generationId,
      externalInvocationId: parent,
    });
  }
  return ordered;
}

function isAncestryBearingSeed(seed: InvocationAncestrySeed): boolean {
  return seed.componentKind === AgentComponentInvocationKind.Subagent;
}
