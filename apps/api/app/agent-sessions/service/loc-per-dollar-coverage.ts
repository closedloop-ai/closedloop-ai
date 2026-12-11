import type { DeliveryWindow } from "@repo/api/src/insights/delivery-kpis/normalized-rows";
import { LinkType } from "@repo/api/src/types/artifact";
import {
  type LocPerDollarCoverage,
  LocPerDollarCoverageState,
} from "@repo/api/src/types/loc-per-dollar-coverage";
import { Prisma, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import type { LimitFunction } from "p-limit";
import type { MergedPrBranchRef } from "@/lib/agent-session-delivery-metrics";
import { createDbFanoutLimiter } from "@/lib/db-fanout";
import {
  type AdmittedBranchPrs,
  linkDeclaresAdmittedPr,
  MergedPrBranchAdmissionKind,
  sessionLinkedPopulationArms,
} from "@/lib/session-pr-links";
import {
  countInIdChunks,
  readInIdChunks,
} from "@/lib/session-pr-links-chunking";
import type { SessionPopulation } from "@/lib/session-pr-links-sql";

export type LocPerDollarCoverageCounts = {
  numeratorSessionCount: number;
  coveredNumeratorSessionCount: number;
  migrationPendingSessionCount: number;
  unrevisionedSessionCount: number;
};

export type LocPerDollarCoverageBasis = {
  denominatorSessionCount: number;
  costBasisCoveredUsd: number;
  costBasisExcludedUsd: number;
};

export async function readLocPerDollarCoverageCounts(
  organizationId: string,
  numeratorCohort: NumeratorBranchCohort,
  delivery: SessionPopulation,
  denominator: SessionPopulation,
  callerLimiter?: LimitFunction
): Promise<LocPerDollarCoverageCounts | null> {
  try {
    return await withDb(async (db) => {
      const limiter = callerLimiter ?? createDbFanoutLimiter();
      const links = await readInIdChunks(
        [...numeratorCohort.keys()],
        (chunk) =>
          db.artifactLink.findMany({
            where: {
              linkType: LinkType.RelatesTo,
              OR: sessionLinkedPopulationArms(),
              organizationId,
              targetId: { in: chunk },
            },
            select: {
              sourceId: true,
              targetId: true,
              metadata: true,
              branchParticipation: true,
            },
          }),
        limiter
      );
      const numeratorArtifactIds = resolveNumeratorArtifactIds(
        links,
        numeratorCohort
      );
      if (numeratorArtifactIds.length === 0) {
        return EMPTY_COUNTS;
      }
      const [rows, coveredNumeratorSessionCount] = await Promise.all([
        readInIdChunks(
          numeratorArtifactIds,
          (chunk) =>
            db.$queryRaw<
              {
                dataRevision: number | null;
                pendingChunkRevision: number | null;
              }[]
            >(Prisma.sql`
              SELECT
                sd.data_revision AS "dataRevision",
                sd.pending_chunk_revision AS "pendingChunkRevision"
              FROM session_detail sd
              WHERE sd.artifact_id = ANY(${chunk}::uuid[])
                AND sd.organization_id = ${organizationId}::uuid
                AND ${delivery.containsSql(Prisma.sql`sd.artifact_id`)}
            `),
          limiter
        ),
        countInIdChunks(
          numeratorArtifactIds,
          async (chunk) => {
            const [row] = await db.$queryRaw<{ count: number }[]>(Prisma.sql`
              SELECT count(*)::int AS count
              FROM session_detail sd
              WHERE sd.artifact_id = ANY(${chunk}::uuid[])
                AND sd.organization_id = ${organizationId}::uuid
                AND ${denominator.containsSql(Prisma.sql`sd.artifact_id`)}
            `);
            return Number(row?.count ?? 0);
          },
          limiter
        ),
      ]);
      return {
        numeratorSessionCount: rows.length,
        coveredNumeratorSessionCount,
        migrationPendingSessionCount: rows.filter(
          (row) => row.pendingChunkRevision !== null
        ).length,
        unrevisionedSessionCount: rows.filter(
          (row) => row.dataRevision === null
        ).length,
      };
    });
  } catch (error) {
    log.error("Sessions LOC/$ coverage probe failed", {
      organizationId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

export function resolveNumeratorBranchCohort(
  mergedBranches: readonly MergedPrBranchRef[],
  mergeWindow: DeliveryWindow | null
): NumeratorBranchCohort {
  const cohort = new Map<string, MutableAdmittedBranchPrs>();
  for (const ref of mergedBranches) {
    const inWindow =
      mergeWindow === null ||
      (ref.mergedAtMs >= mergeWindow.start &&
        ref.mergedAtMs <= mergeWindow.end);
    if (!inWindow) {
      continue;
    }
    const admitted = cohort.get(ref.branchArtifactId) ?? {
      identities: new Set<string>(),
      legacyUniqueFallback: false,
      tierTwoUniqueBranchFallback: false,
    };
    if (ref.prIdentity === null) {
      if (
        ref.admissionKind === MergedPrBranchAdmissionKind.TierTwoUniqueBranch
      ) {
        admitted.tierTwoUniqueBranchFallback = true;
      } else {
        admitted.legacyUniqueFallback = true;
      }
    } else {
      admitted.identities.add(ref.prIdentity);
    }
    cohort.set(ref.branchArtifactId, admitted);
  }
  return cohort;
}

const EMPTY_COUNTS: LocPerDollarCoverageCounts = {
  numeratorSessionCount: 0,
  coveredNumeratorSessionCount: 0,
  migrationPendingSessionCount: 0,
  unrevisionedSessionCount: 0,
};

export function foldLocPerDollarCoverage(
  counts: LocPerDollarCoverageCounts | null,
  basis: LocPerDollarCoverageBasis
): LocPerDollarCoverage {
  const shared = {
    denominatorSessionCount: basis.denominatorSessionCount,
    costBasisCoveredUsd: basis.costBasisCoveredUsd,
    costBasisExcludedUsd: basis.costBasisExcludedUsd,
  };
  if (counts === null) {
    return {
      ...shared,
      state: LocPerDollarCoverageState.Failed,
      numeratorSessionCount: 0,
      excludedSessionCount: 0,
    };
  }
  const excludedSessionCount = Math.max(
    0,
    counts.numeratorSessionCount - counts.coveredNumeratorSessionCount
  );
  return {
    ...shared,
    numeratorSessionCount: counts.numeratorSessionCount,
    excludedSessionCount,
    state: resolveCoverageState(counts, excludedSessionCount, basis),
  };
}

function resolveCoverageState(
  counts: LocPerDollarCoverageCounts,
  excludedSessionCount: number,
  basis: LocPerDollarCoverageBasis
): LocPerDollarCoverageState {
  if (counts.numeratorSessionCount === 0) {
    return LocPerDollarCoverageState.Complete;
  }
  if (counts.migrationPendingSessionCount > 0) {
    return LocPerDollarCoverageState.MigrationPending;
  }
  if (counts.unrevisionedSessionCount > 0) {
    return LocPerDollarCoverageState.Stale;
  }
  if (excludedSessionCount > 0) {
    return LocPerDollarCoverageState.Missing;
  }
  if (basis.costBasisExcludedUsd > 0) {
    return LocPerDollarCoverageState.CostBasisExcluded;
  }
  return LocPerDollarCoverageState.Complete;
}

export type NumeratorBranchCohort = ReadonlyMap<string, AdmittedBranchPrs>;

type MutableAdmittedBranchPrs = {
  identities: Set<string>;
  legacyUniqueFallback: boolean;
  tierTwoUniqueBranchFallback: boolean;
};

function resolveNumeratorArtifactIds(
  links: readonly {
    sourceId: string;
    targetId: string;
    metadata: unknown;
    branchParticipation?: string | null;
  }[],
  numeratorCohort: NumeratorBranchCohort
): string[] {
  const sourceIds = new Set<string>();
  for (const link of links) {
    if (
      linkDeclaresAdmittedPr(
        link.metadata,
        numeratorCohort.get(link.targetId),
        link.branchParticipation
      )
    ) {
      sourceIds.add(link.sourceId);
    }
  }
  return [...sourceIds];
}
