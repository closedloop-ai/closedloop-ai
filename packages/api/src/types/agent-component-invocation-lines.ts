import { POSTGRES_INT4_MAX } from "@closedloop-ai/loops-api/column-limits";

export const AGENT_COMPONENT_INVOCATION_MAX_LINES = POSTGRES_INT4_MAX;

export function isValidInvocationLineCount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= AGENT_COMPONENT_INVOCATION_MAX_LINES
  );
}

export const AGENT_COMPONENT_INVOCATION_LINE_KEYS = [
  "linesAdded",
  "linesRemoved",
] as const;

export function hasAgentComponentInvocationLines(item: {
  linesAdded?: number;
  linesRemoved?: number;
}): boolean {
  return AGENT_COMPONENT_INVOCATION_LINE_KEYS.some(
    (key) => item[key] !== undefined
  );
}

export type InvocationLineContribution = {
  providerToolUseId?: string | null;
  linesAdded: number;
  linesRemoved: number;
};

export type InvocationLineReconciliation = {
  attributedAdded: number;
  attributedRemoved: number;
  attributedCalls: number;
  unjoinableCalls: number;
  sessionLinesKnown: boolean;
  residualAdded: number | null;
  residualRemoved: number | null;
};

export function reconcileAttributedInvocationLines(
  contributions: readonly InvocationLineContribution[],
  sessionLines: { linesAdded: number; linesRemoved: number } | null
): InvocationLineReconciliation {
  let attributedAdded = 0;
  let attributedRemoved = 0;
  let attributedCalls = 0;
  let unjoinableCalls = 0;
  for (const contribution of contributions) {
    if (
      !(
        isValidInvocationLineCount(contribution.linesAdded) &&
        isValidInvocationLineCount(contribution.linesRemoved)
      )
    ) {
      continue;
    }
    if (
      contribution.providerToolUseId === undefined ||
      contribution.providerToolUseId === null ||
      contribution.providerToolUseId.length === 0
    ) {
      unjoinableCalls += 1;
      continue;
    }
    attributedAdded += contribution.linesAdded;
    attributedRemoved += contribution.linesRemoved;
    attributedCalls += 1;
  }
  const sessionLinesKnown =
    sessionLines !== null &&
    isValidInvocationLineCount(sessionLines.linesAdded) &&
    isValidInvocationLineCount(sessionLines.linesRemoved);
  return {
    attributedAdded,
    attributedRemoved,
    attributedCalls,
    unjoinableCalls,
    sessionLinesKnown,
    residualAdded: sessionLinesKnown
      ? (sessionLines as { linesAdded: number }).linesAdded - attributedAdded
      : null,
    residualRemoved: sessionLinesKnown
      ? (sessionLines as { linesRemoved: number }).linesRemoved -
        attributedRemoved
      : null,
  };
}

export const InvocationLocPerDollarUncoveredOperand = {
  Cost: "cost",
  Lines: "lines",
  Both: "both",
} as const;
export type InvocationLocPerDollarUncoveredOperand =
  (typeof InvocationLocPerDollarUncoveredOperand)[keyof typeof InvocationLocPerDollarUncoveredOperand];

export type InvocationLocPerDollarResult =
  | { state: "resolved"; locPerDollar: number }
  | { state: "undefinedRatio"; reason: "zero_cost" }
  | {
      state: "suppressed";
      uncoveredOperand: InvocationLocPerDollarUncoveredOperand;
    };

export function resolveInvocationLocPerDollar(input: {
  lines: number | null;
  costUsd: number | null;
}): InvocationLocPerDollarResult {
  const linesCovered = isValidInvocationLineCount(input.lines);
  const costCovered =
    input.costUsd !== null &&
    Number.isFinite(input.costUsd) &&
    input.costUsd >= 0;
  if (linesCovered && costCovered) {
    const costUsd = input.costUsd as number;
    if (costUsd === 0) {
      return { state: "undefinedRatio", reason: "zero_cost" };
    }
    return {
      state: "resolved",
      locPerDollar: (input.lines as number) / costUsd,
    };
  }
  if (linesCovered) {
    return {
      state: "suppressed",
      uncoveredOperand: InvocationLocPerDollarUncoveredOperand.Cost,
    };
  }
  if (costCovered) {
    return {
      state: "suppressed",
      uncoveredOperand: InvocationLocPerDollarUncoveredOperand.Lines,
    };
  }
  return {
    state: "suppressed",
    uncoveredOperand: InvocationLocPerDollarUncoveredOperand.Both,
  };
}
