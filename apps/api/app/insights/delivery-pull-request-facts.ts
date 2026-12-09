import { ArtifactType, Prisma } from "@repo/database";
import { readPullRequestMetricFacts } from "@/app/branches/branch-pull-request-window-metrics";
import { cloudBranchProductEligibilitySetSql } from "@/app/branches/branch-stored-gate-sql";
import { artifactScopeSql } from "./merged-pr-queries";
import type { InsightsScopeContext } from "./service/scope";

const CURRENT_WINDOW_KEY = "current";
const PRIOR_WINDOW_KEY = "prior";

export type DeliveryPullRequestFacts = {
  merged: number;
  sized: number;
  closedUnmerged: number;
  medianSize: number | null;
  priorMerged: number;
  prior: {
    merged: number;
    closedUnmerged: number;
    medianSize: number | null;
  } | null;
};

export async function readDeliveryPullRequestFacts(
  ctx: InsightsScopeContext,
  range: {
    start: Date;
    end: Date;
    priorStart: Date | null;
    priorEnd: Date;
  }
): Promise<DeliveryPullRequestFacts> {
  const facts = await readPullRequestMetricFacts(
    ctx.organizationId,
    Prisma.sql`SELECT a.id
      FROM artifacts a
      INNER JOIN branch_detail b ON b.artifact_id = a.id
      WHERE ${artifactScopeSql(ctx)}
        AND a.type = ${ArtifactType.BRANCH}::"ArtifactType"
        AND ${cloudBranchProductEligibilitySetSql()}`,
    [
      {
        key: CURRENT_WINDOW_KEY,
        startAt: range.start.toISOString(),
        endAt: range.end.toISOString(),
      },
      ...(range.priorStart === null
        ? []
        : [
            {
              key: PRIOR_WINDOW_KEY,
              startAt: range.priorStart.toISOString(),
              endAt: range.priorEnd.toISOString(),
            },
          ]),
    ]
  );
  const current = facts.windows.get(CURRENT_WINDOW_KEY);
  const prior = facts.windows.get(PRIOR_WINDOW_KEY);
  return {
    merged: current?.merged ?? 0,
    sized: current?.sized ?? 0,
    closedUnmerged: current?.closedUnmerged ?? 0,
    medianSize: current?.medianSize ?? null,
    priorMerged: prior?.merged ?? 0,
    prior: prior
      ? {
          merged: prior.merged,
          closedUnmerged: prior.closedUnmerged,
          medianSize: prior.medianSize,
        }
      : null,
  };
}
