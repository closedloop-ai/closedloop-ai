import type { AgentComponentFindingsFunnel } from "@repo/api/src/types/agent-component-findings-funnel";
import { AgentComponentFindingsProvenance } from "@repo/api/src/types/agent-component-findings-provenance";
import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import {
  CodeReviewResultBucket,
  type CodeReviewResultEnvelope,
  codeReviewFindingReviewerId,
  codeReviewFindingVerdict,
} from "./review-result-envelope.ts";

const CODE_REVIEW_WORKER_COMPONENT_KEY = "code-review:code-review-worker";
const CODE_REVIEW_WORKER_GRAPH_COMPONENT_KEY =
  "code-review:code-review-worker-graph";

const GRAPH_ROLE_COMPONENT_KEYS: readonly string[] = [
  CODE_REVIEW_WORKER_GRAPH_COMPONENT_KEY,
  CODE_REVIEW_WORKER_COMPONENT_KEY,
];
const DEFAULT_ROLE_COMPONENT_KEYS: readonly string[] = [
  CODE_REVIEW_WORKER_COMPONENT_KEY,
];

const REVIEWER_COMPONENT_KEYS: ReadonlyMap<string, readonly string[]> = new Map(
  [
    ["auditor", DEFAULT_ROLE_COMPONENT_KEYS],
    ["unified_auditor", DEFAULT_ROLE_COMPONENT_KEYS],
    ["bug_hunter_a", DEFAULT_ROLE_COMPONENT_KEYS],
    ["test_quality", DEFAULT_ROLE_COMPONENT_KEYS],
    ["bhb", GRAPH_ROLE_COMPONENT_KEYS],
    ["bug_hunter_b", GRAPH_ROLE_COMPONENT_KEYS],
    ["impact", GRAPH_ROLE_COMPONENT_KEYS],
    ["design_critic", GRAPH_ROLE_COMPONENT_KEYS],
    ["fast", GRAPH_ROLE_COMPONENT_KEYS],
    ["fast_path_reviewer", GRAPH_ROLE_COMPONENT_KEYS],
  ]
);

export const CODE_REVIEW_FUNNEL_COMPONENT_KEYS: ReadonlySet<string> = new Set(
  [...REVIEWER_COMPONENT_KEYS.values()].flat()
);

const BUG_HUNTER_A_REVIEWER_ID = /^bha_p\d+$/;
const DOMAIN_CRITIC_REVIEWER_ID = /^domain_\d+$/;

const DETERMINISTIC_REVIEWER_IDS: ReadonlySet<string> = new Set([
  "hygiene",
  "injection-detector",
  "companion-validator",
  "coverage-verifier",
  "signal-extractor",
  "coverage-critic",
  "foundation",
]);

export const CodeReviewReviewerAttribution = {
  Matched: "matched",
  Deterministic: "deterministic",
  Unmatched: "unmatched",
} as const;
export type CodeReviewReviewerAttribution =
  (typeof CodeReviewReviewerAttribution)[keyof typeof CodeReviewReviewerAttribution];

export const CodeReviewComponentAssociation = {
  Exact: "exact",
  Ambiguous: "ambiguous",
} as const;
export type CodeReviewComponentAssociation =
  (typeof CodeReviewComponentAssociation)[keyof typeof CodeReviewComponentAssociation];

export type CodeReviewReviewerFunnel = {
  reviewerId: string;
  funnel: AgentComponentFindingsFunnel | null;
  unadjudicatedFindings: number;
};

export type CodeReviewMatchedReviewerFunnel = CodeReviewReviewerFunnel & {
  componentKind: typeof AgentComponentInvocationKind.Subagent;
  componentKey: string;
  componentKeys: readonly string[];
  association: CodeReviewComponentAssociation;
};

export type CodeReviewRunFindingsAttribution = {
  reviewId: string | null;
  matched: readonly CodeReviewMatchedReviewerFunnel[];
  deterministic: readonly CodeReviewReviewerFunnel[];
  unmatched: readonly CodeReviewReviewerFunnel[];
  unattributedFindings: number;
  unadjudicatedFindings: number;
  fullyAdjudicated: boolean;
};

type ReviewerTally = {
  emitted: number;
  invalidated: number;
  unadjudicated: number;
};

function emptyTally(): ReviewerTally {
  return { emitted: 0, invalidated: 0, unadjudicated: 0 };
}

export function classifyCodeReviewReviewer(reviewerId: string): {
  attribution: CodeReviewReviewerAttribution;
  componentKeys: readonly string[];
} {
  const exact = REVIEWER_COMPONENT_KEYS.get(reviewerId);
  if (exact !== undefined) {
    return {
      attribution: CodeReviewReviewerAttribution.Matched,
      componentKeys: exact,
    };
  }
  if (
    BUG_HUNTER_A_REVIEWER_ID.test(reviewerId) ||
    DOMAIN_CRITIC_REVIEWER_ID.test(reviewerId)
  ) {
    return {
      attribution: CodeReviewReviewerAttribution.Matched,
      componentKeys: DEFAULT_ROLE_COMPONENT_KEYS,
    };
  }
  if (DETERMINISTIC_REVIEWER_IDS.has(reviewerId)) {
    return {
      attribution: CodeReviewReviewerAttribution.Deterministic,
      componentKeys: [],
    };
  }
  return {
    attribution: CodeReviewReviewerAttribution.Unmatched,
    componentKeys: [],
  };
}

function tallyFinding(
  tally: ReviewerTally,
  bucket: CodeReviewResultBucket,
  finding: unknown
): void {
  if (codeReviewFindingVerdict(finding) === "") {
    tally.unadjudicated += 1;
    return;
  }
  tally.emitted += 1;
  if (bucket === CodeReviewResultBucket.Rejected) {
    tally.invalidated += 1;
  }
}

function tallyByReviewer(envelope: CodeReviewResultEnvelope): {
  tallies: Map<string, ReviewerTally>;
  unattributedFindings: number;
  unattributedUnadjudicatedFindings: number;
} {
  const tallies = new Map<string, ReviewerTally>();
  let unattributedFindings = 0;
  let unattributedUnadjudicatedFindings = 0;
  for (const bucket of [
    CodeReviewResultBucket.Verified,
    CodeReviewResultBucket.Justified,
    CodeReviewResultBucket.Rejected,
    CodeReviewResultBucket.PendingVerification,
  ] as const) {
    for (const finding of envelope.buckets[bucket]) {
      const reviewerId = codeReviewFindingReviewerId(finding);
      if (reviewerId === "") {
        unattributedFindings += 1;
        if (codeReviewFindingVerdict(finding) === "") {
          unattributedUnadjudicatedFindings += 1;
        }
        continue;
      }
      const tally = tallies.get(reviewerId) ?? emptyTally();
      tallyFinding(tally, bucket, finding);
      tallies.set(reviewerId, tally);
    }
  }
  return { tallies, unattributedFindings, unattributedUnadjudicatedFindings };
}

function reviewerFunnel(
  reviewerId: string,
  tally: ReviewerTally
): CodeReviewReviewerFunnel {
  return {
    reviewerId,
    funnel:
      tally.emitted === 0
        ? null
        : {
            findingsEmitted: tally.emitted,
            findingsInvalidated: tally.invalidated,
            findingsProvenance: AgentComponentFindingsProvenance.PluginEmitted,
          },
    unadjudicatedFindings: tally.unadjudicated,
  };
}

function primaryKeyOccupancy(
  reviewerIds: readonly string[]
): ReadonlyMap<string, number> {
  const occupancy = new Map<string, number>();
  for (const reviewerId of reviewerIds) {
    const [primary] = classifyCodeReviewReviewer(reviewerId).componentKeys;
    if (primary !== undefined) {
      occupancy.set(primary, (occupancy.get(primary) ?? 0) + 1);
    }
  }
  return occupancy;
}

export function attributeCodeReviewFindings(
  envelope: CodeReviewResultEnvelope
): CodeReviewRunFindingsAttribution {
  const { tallies, unattributedFindings, unattributedUnadjudicatedFindings } =
    tallyByReviewer(envelope);
  const matched: CodeReviewMatchedReviewerFunnel[] = [];
  const deterministic: CodeReviewReviewerFunnel[] = [];
  const unmatched: CodeReviewReviewerFunnel[] = [];
  let unadjudicatedFindings = unattributedUnadjudicatedFindings;
  const ordered = [...tallies.entries()].sort(([left], [right]) =>
    left < right ? -1 : 1
  );
  const occupancy = primaryKeyOccupancy(
    ordered.map(([reviewerId]) => reviewerId)
  );
  for (const [reviewerId, tally] of ordered) {
    const entry = reviewerFunnel(reviewerId, tally);
    unadjudicatedFindings += entry.unadjudicatedFindings;
    const { attribution, componentKeys } =
      classifyCodeReviewReviewer(reviewerId);
    const [primary] = componentKeys;
    if (
      attribution === CodeReviewReviewerAttribution.Matched &&
      primary !== undefined
    ) {
      const shared = (occupancy.get(primary) ?? 0) > 1;
      matched.push({
        ...entry,
        componentKind: AgentComponentInvocationKind.Subagent,
        componentKey: primary,
        componentKeys,
        association:
          componentKeys.length > 1 || shared
            ? CodeReviewComponentAssociation.Ambiguous
            : CodeReviewComponentAssociation.Exact,
      });
      continue;
    }
    if (attribution === CodeReviewReviewerAttribution.Deterministic) {
      deterministic.push(entry);
      continue;
    }
    unmatched.push(entry);
  }
  return {
    reviewId: envelope.reviewId,
    matched,
    deterministic,
    unmatched,
    unattributedFindings,
    unadjudicatedFindings,
    fullyAdjudicated: unadjudicatedFindings === 0,
  };
}
