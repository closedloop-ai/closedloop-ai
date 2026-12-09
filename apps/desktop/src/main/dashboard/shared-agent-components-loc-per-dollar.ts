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
  locPerDollarFromCoercedLines,
  measuredCostSessionIds,
} from "@repo/api/src/utils/loc-per-dollar";
import type { SharedAgentSessionLocCost } from "../session/session-loc-cost.js";

export function locPerDollarForKind(
  kind: string,
  sessionIds: Iterable<string>,
  locCostBySession: Map<string, SharedAgentSessionLocCost>
): number | null {
  if (!isLocPerDollarVerifiableKind(kind as AgentComponentKind)) {
    return null;
  }
  const terms = computeLocPerDollarTerms(sessionIds, locCostBySession);
  return locPerDollarFromCoercedLines(terms.lines, terms.cost);
}

export function foldPopulationLocPerDollar(
  components: readonly Pick<AgentComponent, "slug" | "kind">[],
  sessionIdsBySlug: Map<string, Iterable<string>>,
  locCostBySession: Map<string, SharedAgentSessionLocCost>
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
  const union = computeLocPerDollarTerms(unionSessionIds, locCostBySession);
  const locPerDollar = locPerDollarFromCoercedLines(union.lines, union.cost);
  return {
    locPerDollar,
    sampleSize: locPerDollar === null ? 0 : sampleSize,
  };
}

export function emitDesktopLocPerDollar(
  kind: string,
  sessionIds: Iterable<string>,
  locCostBySession: Map<string, SharedAgentSessionLocCost>
): {
  locPerDollar: number | null;
  locPerDollarUncoveredOperand?: InvocationLocPerDollarUncoveredOperand;
} {
  const locPerDollar = locPerDollarForKind(kind, sessionIds, locCostBySession);
  const uncoveredOperand = locPerDollarUncoveredOperand(
    kind,
    sessionIds,
    locCostBySession
  );
  return {
    locPerDollar,
    ...(locPerDollar === null && uncoveredOperand !== undefined
      ? { locPerDollarUncoveredOperand: uncoveredOperand }
      : {}),
  };
}

export function locPerDollarUncoveredOperand(
  kind: string,
  sessionIds: Iterable<string>,
  locCostBySession: Map<string, SharedAgentSessionLocCost>
): InvocationLocPerDollarUncoveredOperand | undefined {
  if (!isLocPerDollarVerifiableKind(kind as AgentComponentKind)) {
    return InvocationLocPerDollarUncoveredOperand.Lines;
  }
  const terms = computeLocPerDollarTerms(sessionIds, locCostBySession);
  const resolved = resolveInvocationLocPerDollar({
    lines: terms.lines > 0 ? terms.lines : null,
    costUsd: terms.cost > 0 ? terms.cost : null,
  });
  return resolved.state === "suppressed"
    ? resolved.uncoveredOperand
    : undefined;
}

export function applyDesktopLocPerDollar(
  items: Pick<AgentComponent, "id" | "kind" | "locPerDollar">[],
  sessionIdsByComponentId: Map<string, Set<string>>,
  locCostBySession: Map<string, SharedAgentSessionLocCost>
): void {
  for (const item of items) {
    Object.assign(
      item,
      emitDesktopLocPerDollar(
        item.kind,
        sessionIdsByComponentId.get(item.id) ?? [],
        locCostBySession
      )
    );
  }
}
