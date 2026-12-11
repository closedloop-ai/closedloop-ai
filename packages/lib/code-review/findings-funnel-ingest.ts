import {
  attributeCodeReviewFindings,
  type CodeReviewRunFindingsAttribution,
} from "./findings-funnel-attribution.ts";
import {
  type CodeReviewResultEnvelopeRejection,
  codeReviewResultBucketShapeRejection,
  codeReviewResultFindingsPresent,
  parseCodeReviewResultEnvelope,
} from "./review-result-envelope.ts";

export type CodeReviewRunSource = {
  runId: string;
  envelope: unknown;
};

export const CODE_REVIEW_FINDINGS_FOLD_BUDGET = 50_000;

export type CodeReviewCountCappedRun = {
  runId: string;
  findingsPresent: number;
  exceedsWholeBudget: boolean;
};

export type CodeReviewBudgetSpend = {
  runId: string;
  findingsCharged: number;
};

export type CodeReviewUnreadableRun = {
  runId: string;
  rejection: CodeReviewResultEnvelopeRejection | null;
};

export type CodeReviewFindingsIngest = {
  runs: readonly (CodeReviewRunFindingsAttribution & { runId: string })[];
  unreadableRuns: readonly CodeReviewUnreadableRun[];
  countCappedRuns: readonly CodeReviewCountCappedRun[];
  budgetSpend: readonly CodeReviewBudgetSpend[];
  unmatchedReviewerCount: number;
  unattributedFindingCount: number;
  fullyAdjudicated: boolean;
};

function compareRunIds(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

export function collectCodeReviewFindings(
  sources: readonly CodeReviewRunSource[]
): CodeReviewFindingsIngest {
  const runs: (CodeReviewRunFindingsAttribution & { runId: string })[] = [];
  const unreadableRuns: CodeReviewUnreadableRun[] = [];
  const countCappedRuns: CodeReviewCountCappedRun[] = [];
  const budgetSpend: CodeReviewBudgetSpend[] = [];
  const seenRunIds = new Set<string>();
  let unmatchedReviewerCount = 0;
  let unattributedFindingCount = 0;
  let fullyAdjudicated = true;
  let remainingBudget = CODE_REVIEW_FINDINGS_FOLD_BUDGET;
  const firstBySourceOrder: CodeReviewRunSource[] = [];
  for (const source of sources) {
    if (seenRunIds.has(source.runId)) {
      continue;
    }
    seenRunIds.add(source.runId);
    firstBySourceOrder.push(source);
  }
  const ordered = [...firstBySourceOrder].sort((left, right) =>
    compareRunIds(left.runId, right.runId)
  );
  for (const source of ordered) {
    if (source.envelope === null || source.envelope === undefined) {
      unreadableRuns.push({ runId: source.runId, rejection: null });
      continue;
    }
    const shapeRejection = codeReviewResultBucketShapeRejection(
      source.envelope
    );
    if (shapeRejection !== null) {
      unreadableRuns.push({ runId: source.runId, rejection: shapeRejection });
      continue;
    }
    const findingsPresent = codeReviewResultFindingsPresent(source.envelope);
    if (findingsPresent > remainingBudget) {
      countCappedRuns.push({
        runId: source.runId,
        findingsPresent,
        exceedsWholeBudget: findingsPresent > CODE_REVIEW_FINDINGS_FOLD_BUDGET,
      });
      continue;
    }
    remainingBudget -= findingsPresent;
    budgetSpend.push({ runId: source.runId, findingsCharged: findingsPresent });
    const parsed = parseCodeReviewResultEnvelope(source.envelope);
    if (!parsed.ok) {
      unreadableRuns.push({
        runId: source.runId,
        rejection: parsed.rejection,
      });
      continue;
    }
    const attribution = attributeCodeReviewFindings(parsed.envelope);
    unmatchedReviewerCount += attribution.unmatched.length;
    unattributedFindingCount += attribution.unattributedFindings;
    if (!attribution.fullyAdjudicated) {
      fullyAdjudicated = false;
    }
    runs.push({ runId: source.runId, ...attribution });
  }
  return {
    runs,
    unreadableRuns,
    countCappedRuns,
    budgetSpend: budgetSpend.sort(compareBudgetSpend),
    unmatchedReviewerCount,
    unattributedFindingCount,
    fullyAdjudicated:
      fullyAdjudicated &&
      unreadableRuns.length === 0 &&
      countCappedRuns.length === 0,
  };
}

function compareBudgetSpend(
  left: CodeReviewBudgetSpend,
  right: CodeReviewBudgetSpend
): number {
  if (left.findingsCharged !== right.findingsCharged) {
    return right.findingsCharged - left.findingsCharged;
  }
  return compareRunIds(left.runId, right.runId);
}
