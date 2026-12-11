import type { PricedAllocation } from "@repo/lib/allocation/allocation-contract";

export const CostShareArtifactKind = {
  Branch: "branch",
  Issue: "issue",
  Document: "document",
} as const;
export type CostShareArtifactKind =
  (typeof CostShareArtifactKind)[keyof typeof CostShareArtifactKind];

export const SessionCostCoverage = {
  Complete: "complete",
  Partial: "partial",
  Unavailable: "unavailable",
} as const;
export type SessionCostCoverage =
  (typeof SessionCostCoverage)[keyof typeof SessionCostCoverage];

export type CostShareArtifact = {
  recipientKey: string;
  kind: CostShareArtifactKind;
  label: string;
  title: string | null;
  href?: string;
};

export type SessionCostShare = CostShareArtifact & { amountUsd: number };

export type SessionCostAllocation = {
  sessionId: string;
  sessionLabel: string;
  sessionName: string | null;
  totalUsd: number | null;
  shares: readonly SessionCostShare[];
  unattributedUsd: number;
};

export type ArtifactCostRow = CostShareArtifact & {
  amountUsd: number | null;
  percentOfTotal: number | null;
  sessionCount: number;
  isCurrent: boolean;
};

export type SessionCostBreakdown = {
  sessionCount: number;
  missingSessionCount: number;
  totalUsd: number;
  unattributedUsd: number;
  rows: readonly ArtifactCostRow[];
  coverage: SessionCostCoverage;
};

const MICROS_PER_USD = 1_000_000;

export function sessionCostAllocationFromPriced(
  session: Pick<
    SessionCostAllocation,
    "sessionId" | "sessionLabel" | "sessionName"
  >,
  priced: PricedAllocation | null,
  recipients: ReadonlyMap<string, CostShareArtifact>
): SessionCostAllocation {
  if (!priced) {
    return { ...session, totalUsd: null, shares: [], unattributedUsd: 0 };
  }
  let unnamedMicros = 0;
  const shares: SessionCostShare[] = [];
  for (const share of priced.recipients) {
    const micros = share.provenMicros + share.estimatedMicros;
    const artifact = recipients.get(share.recipientKey);
    if (artifact) {
      shares.push({ ...artifact, amountUsd: micros / MICROS_PER_USD });
    } else {
      unnamedMicros += micros;
    }
  }
  return {
    ...session,
    totalUsd: priced.totalMicros / MICROS_PER_USD,
    shares: shares.sort(byAmountDescending),
    unattributedUsd:
      (priced.unattributedMicros + unnamedMicros) / MICROS_PER_USD,
  };
}

export function aggregateSessionCostShares(
  allocations: readonly SessionCostAllocation[],
  current: CostShareArtifact
): SessionCostBreakdown {
  const sessions = new Map(
    allocations.map((allocation) => [allocation.sessionId, allocation])
  );
  const byRecipient = new Map<
    string,
    { artifact: CostShareArtifact; amountUsd: number; sessions: Set<string> }
  >();
  let totalUsd = 0;
  let unattributedUsd = 0;
  let missingSessionCount = 0;
  for (const allocation of sessions.values()) {
    if (allocation.totalUsd === null) {
      missingSessionCount += 1;
      continue;
    }
    totalUsd += allocation.totalUsd;
    unattributedUsd += allocation.unattributedUsd;
    for (const share of allocation.shares) {
      const entry = byRecipient.get(share.recipientKey) ?? {
        artifact: share,
        amountUsd: 0,
        sessions: new Set<string>(),
      };
      entry.amountUsd += share.amountUsd;
      entry.sessions.add(allocation.sessionId);
      byRecipient.set(share.recipientKey, entry);
    }
  }
  const percentOf = (amountUsd: number) =>
    totalUsd > 0 ? (amountUsd / totalUsd) * 100 : null;
  const currentEntry = byRecipient.get(current.recipientKey);
  byRecipient.delete(current.recipientKey);
  const others = [...byRecipient.values()]
    .map(
      ({
        artifact,
        amountUsd,
        sessions: recipientSessions,
      }): ArtifactCostRow => ({
        ...toArtifact(artifact),
        amountUsd,
        percentOfTotal: percentOf(amountUsd),
        sessionCount: recipientSessions.size,
        isCurrent: false,
      })
    )
    .sort(byAmountDescending);
  const currentRow: ArtifactCostRow = {
    ...current,
    amountUsd: currentEntry?.amountUsd ?? null,
    percentOfTotal: currentEntry ? percentOf(currentEntry.amountUsd) : null,
    sessionCount: currentEntry?.sessions.size ?? 0,
    isCurrent: true,
  };
  return {
    sessionCount: sessions.size,
    missingSessionCount,
    totalUsd,
    unattributedUsd,
    rows: [currentRow, ...others],
    coverage: coverageOf(sessions.size, missingSessionCount),
  };
}

export function singleSessionCostBreakdown(
  allocation: SessionCostAllocation,
  current?: CostShareArtifact
): SessionCostBreakdown {
  if (current) {
    return aggregateSessionCostShares([allocation], current);
  }
  const totalUsd = allocation.totalUsd ?? 0;
  return {
    sessionCount: 1,
    missingSessionCount: allocation.totalUsd === null ? 1 : 0,
    totalUsd,
    unattributedUsd: allocation.unattributedUsd,
    rows: allocation.shares.map((share) => ({
      ...toArtifact(share),
      amountUsd: share.amountUsd,
      percentOfTotal: totalUsd > 0 ? (share.amountUsd / totalUsd) * 100 : null,
      sessionCount: 1,
      isCurrent: false,
    })),
    coverage: coverageOf(1, allocation.totalUsd === null ? 1 : 0),
  };
}

export function reconciledCostUsd(breakdown: SessionCostBreakdown): number {
  return breakdown.rows.reduce(
    (sum, row) => sum + (row.amountUsd ?? 0),
    breakdown.unattributedUsd
  );
}

function coverageOf(
  sessionCount: number,
  missingSessionCount: number
): SessionCostCoverage {
  if (missingSessionCount === 0) {
    return SessionCostCoverage.Complete;
  }
  return missingSessionCount === sessionCount
    ? SessionCostCoverage.Unavailable
    : SessionCostCoverage.Partial;
}

function toArtifact({
  recipientKey,
  kind,
  label,
  title,
  href,
}: CostShareArtifact): CostShareArtifact {
  return href === undefined
    ? { recipientKey, kind, label, title }
    : { recipientKey, kind, label, title, href };
}

function byAmountDescending(
  a: { amountUsd: number | null; recipientKey: string },
  b: { amountUsd: number | null; recipientKey: string }
): number {
  const byAmount = (b.amountUsd ?? 0) - (a.amountUsd ?? 0);
  if (byAmount !== 0) {
    return byAmount;
  }
  if (a.recipientKey === b.recipientKey) {
    return 0;
  }
  return a.recipientKey < b.recipientKey ? -1 : 1;
}
