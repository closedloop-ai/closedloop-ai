import {
  comparableKpi,
  KpiFormat,
  kpi,
  SizeCoveragePopulation,
  withSizeCoverage,
} from "@closedloop-ai/loops-api/insights";
import type { KpiStat } from "@repo/api/src/types/insights";
import { MERGED_LOC_LABEL } from "@repo/api/src/types/insights-loc-terminology-flag";
import { round } from "@repo/api/src/utils/math";
import {
  mergedPullRequestLoc,
  resolveMergedPullRequestTwins,
} from "@repo/lib/pull-requests/merged-pr-twin-resolution";
import type { DeliveryPullRequestFacts } from "./delivery-pull-request-facts";

export type ProjectedPrIdentityInput = {
  id: string;
  number: number;
  githubId: string | null;
  repository?: { fullName: string } | null;
  repositoryFullName: string | null;
  repositoryId: string | null;
};

export type MergedPrLocInput = ProjectedPrIdentityInput & {
  additions: number | null;
  deletions: number | null;
};

export type MergedPrLocTotals = {
  totalLines: number;
  knownLocValues: number[];
  prCount: number;
  unknownLocCount: number;
};

export function projectedPrIdentity(pr: ProjectedPrIdentityInput): string {
  const repositoryFullName = projectedRepositoryFullName(pr);
  if (repositoryFullName) {
    return `repo:${repositoryFullName.toLowerCase()}#${pr.number}`;
  }
  if (pr.repositoryId) {
    return `repoId:${pr.repositoryId}#${pr.number}`;
  }
  if (pr.githubId) {
    return `gh:${pr.githubId}`;
  }
  return `row:${pr.id}`;
}

export function dedupeMergedPrs<T extends MergedPrLocInput>(
  rows: readonly T[]
): T[] {
  return resolveMergedPullRequestTwins(rows, projectedPrIdentity).values;
}

export function dedupeMergedPrsWithEarliestCreation<
  T extends MergedPrLocInput & { branchArtifact: { createdAt: Date } },
>(rows: readonly T[]): T[] {
  const earliestMsByIdentity = new Map<string, number>();
  for (const row of rows) {
    const identity = projectedPrIdentity(row);
    const createdMs = row.branchArtifact.createdAt.getTime();
    const existing = earliestMsByIdentity.get(identity);
    if (existing === undefined || createdMs < existing) {
      earliestMsByIdentity.set(identity, createdMs);
    }
  }
  return dedupeMergedPrs(rows).map((winner) => {
    const earliestMs = earliestMsByIdentity.get(projectedPrIdentity(winner));
    if (
      earliestMs === undefined ||
      earliestMs === winner.branchArtifact.createdAt.getTime()
    ) {
      return winner;
    }
    return {
      ...winner,
      branchArtifact: {
        ...winner.branchArtifact,
        createdAt: new Date(earliestMs),
      },
    };
  });
}

export function mergedPrLocTotals(
  dedupedRows: readonly MergedPrLocInput[]
): MergedPrLocTotals {
  const knownLocValues: number[] = [];
  for (const pr of dedupedRows) {
    const loc = mergedPullRequestLoc(pr);
    if (loc !== null) {
      knownLocValues.push(loc);
    }
  }
  return {
    totalLines: knownLocValues.reduce((sum, loc) => sum + loc, 0),
    knownLocValues,
    prCount: dedupedRows.length,
    unknownLocCount: dedupedRows.length - knownLocValues.length,
  };
}

function projectedRepositoryFullName(
  pr: ProjectedPrIdentityInput
): string | null {
  return pr.repository?.fullName || pr.repositoryFullName;
}

export type MergedLocKpis = {
  kloc: KpiStat;
  loc: KpiStat;
  mergedKloc: KpiStat;
  mergedLoc: KpiStat;
  prsWithoutLoc: KpiStat;
  prsScanned: KpiStat;
  prSize: KpiStat;
};

export function mergedLocKpis(
  { totalLines, knownLocValues, prCount, unknownLocCount }: MergedPrLocTotals,
  medianPrSize: Pick<
    DeliveryPullRequestFacts,
    "medianSize" | "merged" | "sized"
  > | null,
  prSizeDeltaPct: number | null = null
): MergedLocKpis {
  const klocValue =
    knownLocValues.length > 0 ? round(totalLines / 1000, 1) : null;
  const locValue = knownLocValues.length > 0 ? totalLines : null;
  const coverageSub = (sub: string) =>
    withSizeCoverage(
      sub,
      prCount,
      unknownLocCount,
      SizeCoveragePopulation.Merged
    );
  const medianCoverageSub = (sub: string) =>
    medianPrSize === null
      ? sub
      : withSizeCoverage(
          sub,
          medianPrSize.merged,
          medianPrSize.merged - medianPrSize.sized,
          SizeCoveragePopulation.Merged
        );
  return {
    kloc: kpi(
      "kloc",
      "KLOC merged",
      klocValue,
      KpiFormat.Number,
      coverageSub("thousand lines landed")
    ),
    loc: kpi(
      "loc",
      MERGED_LOC_LABEL,
      locValue,
      KpiFormat.Number,
      coverageSub("lines landed")
    ),
    mergedKloc: kpi(
      "mergedKloc",
      "KLOC merged",
      klocValue,
      KpiFormat.Number,
      "thousand lines landed",
      true
    ),
    mergedLoc: kpi(
      "mergedLoc",
      MERGED_LOC_LABEL,
      locValue,
      KpiFormat.Number,
      "lines landed",
      true
    ),
    prsWithoutLoc: kpi(
      "mergedPrsWithoutLoc",
      "Merged PRs without size",
      unknownLocCount,
      KpiFormat.Number,
      "merged PRs the projection cannot size",
      true
    ),
    prsScanned: kpi(
      "mergedPrsScanned",
      "Merged PRs scanned",
      prCount,
      KpiFormat.Number,
      "deduped merged PRs the size coverage is taken of",
      true
    ),
    prSize: comparableKpi(
      "pr-size",
      "Median PR size",
      medianPrSize?.medianSize ?? null,
      KpiFormat.Number,
      medianCoverageSub("lines changed"),
      prSizeDeltaPct
    ),
  };
}
