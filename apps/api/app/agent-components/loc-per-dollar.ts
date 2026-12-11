import "server-only";

import {
  type AgentComponent,
  type AgentComponentKind,
  isLocPerDollarVerifiableKind,
} from "@repo/api/src/types/agent-component";
import {
  InvocationLocPerDollarUncoveredOperand,
  resolveInvocationLocPerDollar,
} from "@repo/api/src/types/agent-component-invocation-lines";
import {
  computeLocPerDollarTerms,
  locPerDollarCostMeasured,
  locPerDollarFromCoercedLines,
  measuredCostSessionIds,
} from "@repo/api/src/utils/loc-per-dollar";
import {
  LOC_SOURCE_BRANCH_FALLBACK,
  type SessionLocEntry,
} from "@repo/api/src/utils/session-loc";
import { resolveSessionTokenTotal } from "@repo/api/src/utils/session-token-total";
import type { withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import type { MergedComponent } from "./identity";
import {
  loadSessionLocBranchIdentities,
  type SessionLocBranchIdentity,
  sessionLocEntryBranchIdentity,
} from "./session-loc-branch-identity";

type KlocDbClient = Parameters<Parameters<typeof withDb>[0]>[0];

export type SessionLocCost = SessionLocEntry & {
  cost: number;
  tokens: number | null;
  costMeasured: boolean;
};

export const SESSION_LOC_ID_CHUNK_SIZE = 1000;

export async function loadSessionLocCost(
  db: KlocDbClient,
  organizationId: string,
  sessionIds: string[]
): Promise<Map<string, SessionLocCost>> {
  const progress = { chunksRead: 0 };
  try {
    return await readSessionLocCostChunks(
      db,
      organizationId,
      sessionIds,
      progress
    );
  } catch (error) {
    log.error("agent_components_loc_cost_load_failed", {
      chunkCount: Math.ceil(sessionIds.length / SESSION_LOC_ID_CHUNK_SIZE),
      chunksRead: progress.chunksRead,
      error: parseError(error),
      organizationId,
      sessionCount: sessionIds.length,
    });
    return new Map();
  }
}

export function computeLocPerDollar(
  sessionIds: Iterable<string>,
  locCostBySession: Map<string, SessionLocCost>
): number | null {
  const terms = computeLocPerDollarTerms(sessionIds, locCostBySession);
  return locPerDollarFromCoercedLines(terms.lines, terms.cost);
}

export function locPerDollarForKind(
  kind: string,
  sessionIds: Iterable<string>,
  locCostBySession: Map<string, SessionLocCost>
): number | null {
  if (!isLocPerDollarVerifiableKind(kind as AgentComponentKind)) {
    return null;
  }
  return computeLocPerDollar(sessionIds, locCostBySession);
}

export function loadLocCostForMerged(
  db: KlocDbClient,
  organizationId: string,
  mergedMap: Map<string, MergedComponent>
): Promise<Map<string, SessionLocCost>> {
  const allSessionIds = new Set<string>();
  for (const merged of mergedMap.values()) {
    for (const sessionId of merged.sessionIds) {
      allSessionIds.add(sessionId);
    }
  }
  return loadSessionLocCost(db, organizationId, [...allSessionIds]);
}

async function readSessionLocCostChunks(
  db: KlocDbClient,
  organizationId: string,
  sessionIds: string[],
  progress: { chunksRead: number }
): Promise<Map<string, SessionLocCost>> {
  const byId = new Map<string, SessionLocCost>();
  for (
    let start = 0;
    start < sessionIds.length;
    start += SESSION_LOC_ID_CHUNK_SIZE
  ) {
    const idChunk = sessionIds.slice(start, start + SESSION_LOC_ID_CHUNK_SIZE);
    const rows = await db.sessionDetail.findMany({
      where: {
        artifact: { organizationId },
        artifactId: { in: idChunk },
      },
      select: {
        artifactId: true,
        linesAdded: true,
        linesRemoved: true,
        estimatedCost: true,
        inputTokens: true,
        outputTokens: true,
        cacheReadTokens: true,
        cacheWriteTokens: true,
        locSource: true,
        repositoryFullName: true,
      },
    });
    const fallbackBranchBySession = await loadFallbackBranchIdentities(
      db,
      organizationId,
      rows
    );
    for (const row of rows) {
      const loc = (row.linesAdded ?? 0) + (row.linesRemoved ?? 0);
      const { cost, costMeasured } = storedSessionCostCoverage(
        row.estimatedCost === null ? null : Number(row.estimatedCost)
      );
      const branchIdentity = sessionLocEntryBranchIdentity(
        row.artifactId,
        fallbackBranchBySession,
        row.repositoryFullName
      );
      byId.set(row.artifactId, {
        loc,
        cost,
        costMeasured,
        tokens: resolveSessionTokenTotal({
          input: tokenColumnCount(row.inputTokens),
          output: tokenColumnCount(row.outputTokens),
          cacheRead: tokenColumnCount(row.cacheReadTokens),
          cacheWrite: tokenColumnCount(row.cacheWriteTokens),
        }),
        locSource: row.locSource,
        repositoryFullName: branchIdentity.repositoryFullName,
        branch: branchIdentity.branch,
      });
    }
    progress.chunksRead += 1;
  }
  return byId;
}

function loadFallbackBranchIdentities(
  db: KlocDbClient,
  organizationId: string,
  rows: readonly { artifactId: string; locSource: string | null }[]
): Promise<Map<string, SessionLocBranchIdentity>> {
  const fallbackSessionIds = rows
    .filter((row) => row.locSource === LOC_SOURCE_BRANCH_FALLBACK)
    .map((row) => row.artifactId);
  return loadSessionLocBranchIdentities(db, organizationId, fallbackSessionIds);
}

export function foldPopulationLocPerDollar(
  components: readonly Pick<AgentComponent, "slug" | "kind">[],
  sessionIdsBySlug: Map<string, Iterable<string>>,
  locCostBySession: Map<string, SessionLocCost>
): { locPerDollar: number | null; sampleSize: number } {
  const unionSessionIds = new Set<string>();
  let sampleSize = 0;
  for (const component of components) {
    if (!isLocPerDollarVerifiableKind(component.kind)) {
      continue;
    }
    const sessionIds = sessionIdsBySlug.get(component.slug);
    if (!sessionIds) {
      continue;
    }
    const measured = measuredCostSessionIds(sessionIds, locCostBySession);
    if (measured.length === 0) {
      continue;
    }
    for (const sessionId of measured) {
      unionSessionIds.add(sessionId);
    }
    sampleSize += 1;
  }
  const locPerDollar = computeLocPerDollar(unionSessionIds, locCostBySession);
  return {
    locPerDollar,
    sampleSize: locPerDollar === null ? 0 : sampleSize,
  };
}

export function locPerDollarUncoveredOperand(
  kind: string,
  sessionIds: Iterable<string>,
  locCostBySession: Map<string, SessionLocCost>
): InvocationLocPerDollarUncoveredOperand | undefined {
  if (!isLocPerDollarVerifiableKind(kind as AgentComponentKind)) {
    return InvocationLocPerDollarUncoveredOperand.Lines;
  }
  const terms = computeLocPerDollarTerms(sessionIds, locCostBySession);
  const costMeasured =
    measuredCostSessionIds(sessionIds, locCostBySession).length > 0;
  const resolved = resolveInvocationLocPerDollar({
    lines: terms.lines > 0 ? terms.lines : null,
    costUsd: costMeasured ? terms.cost : null,
  });
  return resolved.state === "suppressed"
    ? resolved.uncoveredOperand
    : undefined;
}

export function storedSessionCostCoverage(estimatedCost: number | null): {
  cost: number;
  costMeasured: boolean;
} {
  return {
    cost: estimatedCost ?? 0,
    costMeasured: locPerDollarCostMeasured(estimatedCost),
  };
}

function tokenColumnCount(
  value: bigint | number | null | undefined
): number | null {
  if (typeof value === "bigint") {
    return Number(value);
  }
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
