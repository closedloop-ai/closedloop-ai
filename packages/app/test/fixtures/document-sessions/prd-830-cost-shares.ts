// gardener-support: test and story data, not shipped
import { ATTRIBUTION_CONTRACT_VERSION } from "@repo/api/src/types/attribution-evidence";
import type { DocumentSessionsResponse } from "@repo/api/src/types/document-sessions";
import type { SessionCostSummaryBreakdown } from "@repo/app/shared/components/session-cost/session-cost-summary";
import {
  type CostShareArtifact,
  CostShareArtifactKind,
  type SessionCostAllocation,
  sessionCostAllocationFromPriced,
} from "@repo/app/shared/lib/session-cost/session-cost-shares";
import type { PricedAllocation } from "@repo/lib/allocation/allocation-contract";
import {
  PRD_830_CONTRIBUTING_SESSION_IDS,
  prd830SessionsResponse,
} from "./prd-830-sessions";

/**
 * ISS-14617: PRD-830's 19 real sessions with made-up stored shares, in the
 * allocation contract's own shape (`PricedAllocation`, micros), until
 * ISS-14615 delivers the real ones. Each session's whole cost is its real
 * cost; the split across recipients is illustrative. Artifact names are the
 * real tickets these sessions worked on; the branch names are illustrative
 * (design-fixture exemption, Nerys Applethwaite, 2026-10-15).
 */
export const PRD_830_ARTIFACT: CostShareArtifact = {
  recipientKey: "document:PRD-830",
  kind: CostShareArtifactKind.Document,
  label: "PRD-830",
  title: "Inbox V2",
  href: "/documents/PRD-830",
};

const ISS_14014: CostShareArtifact = {
  recipientKey: "document:ISS-14014",
  kind: CostShareArtifactKind.Issue,
  label: "ISS-14014",
  title: "Inbox v2",
  href: "/documents/ISS-14014",
};
const ISS_13958: CostShareArtifact = {
  recipientKey: "document:ISS-13958",
  kind: CostShareArtifactKind.Issue,
  label: "ISS-13958",
  title: "Group document Sessions tab by contribution",
  href: "/documents/ISS-13958",
};
const ISS_11363: CostShareArtifact = {
  recipientKey: "document:ISS-11363",
  kind: CostShareArtifactKind.Issue,
  label: "ISS-11363",
  title: "Storybook cleanup",
  href: "/documents/ISS-11363",
};
const INBOX_BRANCH: CostShareArtifact = {
  recipientKey: "branch:person-b0e844d2/iss-14014-inbox-v2",
  kind: CostShareArtifactKind.Branch,
  label: "person-b0e844d2/iss-14014-inbox-v2",
  title: null,
};
const GROUPS_BRANCH: CostShareArtifact = {
  recipientKey: "branch:marisolashgrove/iss-13958-session-groups",
  kind: CostShareArtifactKind.Branch,
  label: "marisolashgrove/iss-13958-session-groups",
  title: null,
};

/** A recipient and its fraction of the session's cost; the rest is unattributed. */
type Split = readonly (readonly [CostShareArtifact, number])[];

const CONTRIBUTING_SPLIT: Split = [
  [PRD_830_ARTIFACT, 0.7],
  [ISS_14014, 0.2],
  [INBOX_BRANCH, 0.1],
];
/** SES-101424, the $1,389 session that saved versions 15-17. */
const LARGEST_SESSION_SPLIT: Split = [
  [PRD_830_ARTIFACT, 0.55],
  [ISS_14014, 0.25],
  [INBOX_BRANCH, 0.15],
];
const RELATED_SPLITS: readonly Split[] = [
  [
    [ISS_13958, 0.45],
    [GROUPS_BRANCH, 0.25],
    [PRD_830_ARTIFACT, 0.1],
  ],
  [
    [ISS_11363, 0.6],
    [PRD_830_ARTIFACT, 0.05],
  ],
  [
    [ISS_14014, 0.5],
    [INBOX_BRANCH, 0.2],
    [PRD_830_ARTIFACT, 0.08],
  ],
];
const LARGEST_SESSION_ID = "01a1c87e-9737-757d-894e-c00f6b3c5308";
const BOOKKEEPER_SESSION_ID = "01a17dec-23d2-7718-9169-9508360ba602";

function splitFor(sessionId: string, index: number): Split {
  if (sessionId === LARGEST_SESSION_ID) {
    return LARGEST_SESSION_SPLIT;
  }
  if (PRD_830_CONTRIBUTING_SESSION_IDS.includes(sessionId)) {
    return CONTRIBUTING_SPLIT;
  }
  return RELATED_SPLITS[index % RELATED_SPLITS.length] ?? [];
}

function pricedAllocation(totalUsd: number, split: Split): PricedAllocation {
  const totalMicros = Math.round(totalUsd * 1_000_000);
  const recipients = split.map(([artifact, fraction]) => ({
    recipientKey: artifact.recipientKey,
    provenMicros: Math.round(totalMicros * fraction),
    estimatedMicros: 0,
  }));
  const attributed = recipients.reduce((sum, r) => sum + r.provenMicros, 0);
  return {
    totalMicros,
    unattributedMicros: totalMicros - attributed,
    buckets: [],
    recipients,
  };
}

const ARTIFACTS_BY_KEY = new Map(
  [
    PRD_830_ARTIFACT,
    ISS_14014,
    ISS_13958,
    ISS_11363,
    INBOX_BRANCH,
    GROUPS_BRANCH,
  ].map((artifact) => [artifact.recipientKey, artifact])
);

function allocationsFor(
  splitOf: (sessionId: string, index: number) => Split,
  recipients: ReadonlyMap<string, CostShareArtifact>,
  missingSessionIds: ReadonlySet<string> = new Set()
): SessionCostAllocation[] {
  return prd830SessionsResponse.detail.sessions.map((session, index) =>
    sessionCostAllocationFromPriced(
      {
        sessionId: session.sessionId,
        sessionLabel: session.slug ?? session.sessionId,
        sessionName: session.name,
      },
      session.estimatedCostUsd === null ||
        missingSessionIds.has(session.sessionId)
        ? null
        : pricedAllocation(
            session.estimatedCostUsd,
            splitOf(session.sessionId, index)
          ),
      recipients
    )
  );
}

/** The response as an attributing org reads it: each row's share of PRD-830. */
function attributedResponse(
  allocations: readonly SessionCostAllocation[]
): DocumentSessionsResponse {
  const shareBySession = new Map(
    allocations.map((allocation) => [
      allocation.sessionId,
      allocation.totalUsd === null
        ? null
        : (allocation.shares.find(
            (share) => share.recipientKey === PRD_830_ARTIFACT.recipientKey
          )?.amountUsd ?? 0),
    ])
  );
  const sessions = prd830SessionsResponse.detail.sessions.map((session) => ({
    ...session,
    evenSplitCostUsd: shareBySession.get(session.sessionId) ?? null,
  }));
  const shares = [...shareBySession.values()];
  return {
    ...prd830SessionsResponse,
    attributionContractVersion: ATTRIBUTION_CONTRACT_VERSION,
    detail: {
      ...prd830SessionsResponse.detail,
      sessions,
      attributedCostUsd: shares.reduce<number>(
        (sum, share) => sum + (share ?? 0),
        0
      ),
    },
  };
}

function breakdownOf(
  allocations: readonly SessionCostAllocation[]
): SessionCostSummaryBreakdown {
  return { current: PRD_830_ARTIFACT, allocations };
}

const allocations = allocationsFor(splitFor, ARTIFACTS_BY_KEY);
export const prd830AttributedSessionsResponse = attributedResponse(allocations);
export const prd830CostBreakdown = breakdownOf(allocations);

/** SES-98882 ("bookkeeper") has no cost data. */
const partialAllocations = allocationsFor(
  splitFor,
  ARTIFACTS_BY_KEY,
  new Set([BOOKKEEPER_SESSION_ID])
);
export const prd830PartialCostBreakdown = breakdownOf(partialAllocations);
export const prd830PartialCostResponse: DocumentSessionsResponse = (() => {
  const response = attributedResponse(partialAllocations);
  return {
    ...response,
    detail: {
      ...response.detail,
      sessions: response.detail.sessions.map((session) =>
        session.sessionId === BOOKKEEPER_SESSION_ID
          ? { ...session, estimatedCostUsd: null }
          : session
      ),
    },
  };
})();

/** Every share of PRD-830 measured at zero: the document's cost is a true $0. */
const zeroAllocations = allocationsFor(
  (sessionId, index) =>
    splitFor(sessionId, index).map(([artifact, fraction]) => [
      artifact,
      artifact === PRD_830_ARTIFACT ? 0 : fraction,
    ]),
  ARTIFACTS_BY_KEY
);
export const prd830ZeroCostResponse = attributedResponse(zeroAllocations);
export const prd830ZeroCostBreakdown = breakdownOf(zeroAllocations);

/** No session names PRD-830 as a recipient at all. */
const unattributedAllocations = allocationsFor(
  (sessionId, index) =>
    splitFor(sessionId, index).filter(
      ([artifact]) => artifact !== PRD_830_ARTIFACT
    ),
  ARTIFACTS_BY_KEY
);
export const prd830NotAttributedBreakdown = breakdownOf(
  unattributedAllocations
);

/**
 * Long list: each related session also charges a branch of its own, named
 * after the session, so the split runs to more artifacts than the card shows.
 */
const sessionBranches = new Map(
  prd830SessionsResponse.detail.sessions.map((session) => [
    session.sessionId,
    {
      recipientKey: `branch:${session.slug}`,
      kind: CostShareArtifactKind.Branch,
      label: `claude/${(session.slug ?? session.sessionId).toLowerCase()}`,
      title: null,
    } satisfies CostShareArtifact,
  ])
);
const longListAllocations = allocationsFor(
  (sessionId, index) => {
    const own = sessionBranches.get(sessionId);
    const split = splitFor(sessionId, index);
    return own && !PRD_830_CONTRIBUTING_SESSION_IDS.includes(sessionId)
      ? [...split, [own, 0.15] as const]
      : split;
  },
  new Map<string, CostShareArtifact>([
    ...ARTIFACTS_BY_KEY,
    ...[...sessionBranches.values()].map(
      (branch) => [branch.recipientKey, branch] as const
    ),
  ])
);
export const prd830LongListCostBreakdown = breakdownOf(longListAllocations);

/** The worked example: SES-101424 split across a branch, an issue and a document. */
export const ses101424CostAllocation: SessionCostAllocation = allocations.find(
  (allocation) => allocation.sessionId === LARGEST_SESSION_ID
) ??
  allocations[0] ?? {
    sessionId: LARGEST_SESSION_ID,
    sessionLabel: "SES-101424",
    sessionName: null,
    totalUsd: null,
    shares: [],
    unattributedUsd: 0,
  };
