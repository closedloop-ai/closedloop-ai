import {
  isValidInvocationLineCount,
  reconcileAttributedInvocationLines,
} from "@repo/api/src/types/agent-component-invocation-lines";
import { asRecord } from "@repo/lib/harness/parser-utils";
import type { NormalizedSession } from "../collectors/types.js";
import type { AgentComponentInvocationCandidate } from "./component-invocation-row-writer.js";

export function storedDiffDelta(
  data: Record<string, unknown> | null
): { add: number; del: number } | undefined {
  const delta = asRecord(data?.diffDelta);
  if (!delta) {
    return;
  }
  const add = delta.add;
  const del = delta.del;
  return typeof add === "number" && typeof del === "number"
    ? { add, del }
    : undefined;
}

export function reportInvocationLineReconciliation(
  session: NormalizedSession,
  candidates: readonly AgentComponentInvocationCandidate[],
  log: (message: string) => void
): void {
  const contributions = candidates
    .filter(
      (candidate) =>
        candidate.linesAdded !== null && candidate.linesRemoved !== null
    )
    .map((candidate) => ({
      providerToolUseId: candidate.providerToolUseId,
      linesAdded: candidate.linesAdded as number,
      linesRemoved: candidate.linesRemoved as number,
    }));
  const unjoinableDeltaCalls = (session.toolUses ?? []).filter(
    (toolUse) =>
      toolUse.diffDelta != null &&
      !(toolUse.providerToolUseId ?? toolUse.id ?? "") &&
      !(
        isValidInvocationLineCount(toolUse.diffDelta.add) &&
        isValidInvocationLineCount(toolUse.diffDelta.del)
      )
  ).length;
  if (contributions.length === 0 && unjoinableDeltaCalls === 0) {
    return;
  }
  const reconciliation = reconcileAttributedInvocationLines(
    [
      ...contributions,
      ...Array.from({ length: unjoinableDeltaCalls }, () => ({
        providerToolUseId: null,
        linesAdded: 0,
        linesRemoved: 0,
      })),
    ],
    session.diffStats
      ? {
          linesAdded: session.diffStats.linesAdded,
          linesRemoved: session.diffStats.linesRemoved,
        }
      : null
  );
  const residual = reconciliation.sessionLinesKnown
    ? `residual +${reconciliation.residualAdded}/-${reconciliation.residualRemoved}`
    : "residual unknown (session reported no diffStats)";
  log(
    `component_invocations ${session.sessionId}: attributed +${reconciliation.attributedAdded}/-${reconciliation.attributedRemoved} across ${reconciliation.attributedCalls} invocation(s), ${reconciliation.unjoinableCalls} unjoinable mutating call(s), ${residual}`
  );
}
