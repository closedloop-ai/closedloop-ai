import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import type { AgentComponentInvocationAncestry } from "@repo/api/src/types/agent-component-invocation-ancestry";
import { walkInvocationAncestry } from "@repo/api/src/types/agent-component-invocation-ancestry";
import type { DbHostPrisma } from "../database/prisma-client.js";

type AncestryPrisma = Pick<DbHostPrisma, "client">;

export type LocalInvocationAncestrySeed = {
  id: string;
  session_id: string;
  external_invocation_id: string;
  component_kind: string;
};

type LocalParentEdgeRow = {
  session_id: string;
  external_invocation_id: string;
  parent_external_invocation_id: string | null;
};

const EMPTY_SESSION_EDGES: ReadonlyMap<string, string | null> = new Map();

export async function loadLocalInvocationAncestries(
  prisma: AncestryPrisma,
  rows: readonly LocalInvocationAncestrySeed[]
): Promise<Map<string, AgentComponentInvocationAncestry>> {
  const seeds = rows.filter(isLocalAncestryBearingSeed);
  if (seeds.length === 0) {
    return new Map();
  }
  try {
    return await resolveLocalInvocationAncestries(prisma, seeds);
  } catch {
    return new Map();
  }
}

async function resolveLocalInvocationAncestries(
  prisma: AncestryPrisma,
  seeds: readonly LocalInvocationAncestrySeed[]
): Promise<Map<string, AgentComponentInvocationAncestry>> {
  const sessionIds = Array.from(new Set(seeds.map((row) => row.session_id)));
  const edgeRows = await prisma.client.$queryRawUnsafe<LocalParentEdgeRow[]>(
    `SELECT session_id,
            external_invocation_id,
            json_extract(evidence_pointer, '$.parentExternalInvocationId')
              AS parent_external_invocation_id
       FROM agent_component_invocations
      WHERE component_kind = ?
        AND session_id IN (${sessionIds.map(() => "?").join(", ")})`,
    AgentComponentInvocationKind.Subagent,
    ...sessionIds
  );
  const edgesBySession = new Map<string, Map<string, string | null>>();
  for (const edge of edgeRows) {
    const bySession =
      edgesBySession.get(edge.session_id) ?? new Map<string, string | null>();
    bySession.set(
      edge.external_invocation_id,
      edge.parent_external_invocation_id
    );
    edgesBySession.set(edge.session_id, bySession);
  }
  const resolved = new Map<string, AgentComponentInvocationAncestry>();
  for (const seed of seeds) {
    const ancestry = walkInvocationAncestry(
      seed.external_invocation_id,
      edgesBySession.get(seed.session_id) ?? EMPTY_SESSION_EDGES
    );
    if (ancestry) {
      resolved.set(seed.id, ancestry);
    }
  }
  return resolved;
}

function isLocalAncestryBearingSeed(
  seed: LocalInvocationAncestrySeed
): boolean {
  return seed.component_kind === AgentComponentInvocationKind.Subagent;
}
