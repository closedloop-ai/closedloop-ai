import type { AgentComponentInvocationSessionTreeBound } from "@repo/api/src/types/agent-component-invocation-session-tree";
import { formatSessionTraceCount } from "./session-trace-format";
import type { SessionTrace } from "./session-trace-node";

export type SessionTraceMissingOperand = {
  operand: SessionTraceOperand;
  label: string;
  note: string;
};

export const SessionTraceOperand = {
  Extent: "extent",
  Failure: "failure",
  TurnSpend: "turnSpend",
  TurnTokens: "turnTokens",
  Footprint: "footprint",
  Ancestry: "ancestry",
} as const;
export type SessionTraceOperand =
  (typeof SessionTraceOperand)[keyof typeof SessionTraceOperand];

export type SessionTraceDisclosure = {
  extentCoverage: string;
  missing: readonly SessionTraceMissingOperand[];
  truncation: string | null;
};

export function buildSessionTraceDisclosure(
  trace: SessionTrace,
  bound: AgentComponentInvocationSessionTreeBound
): SessionTraceDisclosure {
  return {
    extentCoverage: extentCoverageSentence(trace),
    missing: collectMissingOperands(trace),
    truncation: bound.truncated
      ? `${formatSessionTraceCount(bound.droppedCount)} of this session's invocations are not in this tree: the read stopped after ${formatSessionTraceCount(bound.maxPages)} pages. Any span whose parent is among them is drawn at the top level, so its ancestry here is wrong, not merely short.`
      : null,
  };
}

function extentCoverageSentence(trace: SessionTrace): string {
  const placed = trace.spanCount;
  if (placed === 0) {
    return "No invocation in this session carries a readable timestamp, so none can be placed on a time axis. They are listed below in session order instead.";
  }
  if (trace.measuredSpanCount === 0) {
    return `No bar's width is measured: nothing records how long a call took yet, so all ${formatSessionTraceCount(placed)} run to the next call or to the close of the one that made them. Read every width as an upper bound on latency, not as latency.`;
  }
  if (trace.inferredSpanCount === 0) {
    return `All ${formatSessionTraceCount(placed)} bar widths are measured elapsed spans.`;
  }
  return `${formatSessionTraceCount(trace.measuredSpanCount)} of ${formatSessionTraceCount(placed)} bar widths are measured elapsed spans. The other ${formatSessionTraceCount(trace.inferredSpanCount)} are hatched: they run to the next sibling or the parent's close, which is an upper bound on latency, not latency.`;
}

function collectMissingOperands(
  trace: SessionTrace
): readonly SessionTraceMissingOperand[] {
  const missing: SessionTraceMissingOperand[] = [];
  if (trace.succeededReportedCount === 0 && trace.spanCount > 0) {
    missing.push({
      operand: SessionTraceOperand.Failure,
      label: "Failures not recorded",
      note: "Nothing on this session reports whether a call succeeded or failed, so the failure count is unknown rather than zero. No span is shown as having succeeded either.",
    });
  }
  if (trace.costReportedCount === 0 && trace.spanCount > 0) {
    missing.push({
      operand: SessionTraceOperand.TurnSpend,
      label: "Turn spend not recorded",
      note: "Nothing on this session reports what a call cost. This is not a session that cost nothing.",
    });
  }
  if (trace.turnTokenReportedCount === 0 && trace.spanCount > 0) {
    missing.push({
      operand: SessionTraceOperand.TurnTokens,
      label: "Turn tokens not recorded",
      note: "Nothing on this session reports input or output tokens. Turn tokens are a separate count from context footprint and the two are never added together.",
    });
  }
  if (trace.footprintReportedCount === 0 && trace.spanCount > 0) {
    missing.push({
      operand: SessionTraceOperand.Footprint,
      label: "Context footprint not recorded",
      note: "Nothing on this session reports how much context a call added to the turns that consumed it.",
    });
  }
  if (trace.maxDepth === 0 && trace.spanCount > 1) {
    missing.push({
      operand: SessionTraceOperand.Ancestry,
      label: "Ancestry is flat",
      note: "Every call on this session is recorded at the top level: no parent was captured, so this tree has one level and the hand-off between calls cannot be shown yet.",
    });
  }
  return missing;
}
