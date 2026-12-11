import {
  METERED_BILLING_MODES,
  SUBSCRIPTION_BILLING_MODES,
} from "@repo/api/src/types/billing-mode";
import { Prisma, withDb } from "@repo/database";
import {
  SESSION_PRICEABLE_SIGNALS,
  SESSION_PRICEABLE_WHERE,
  SESSION_TOKEN_USAGE_SIGNALS,
  SESSION_TOKEN_USAGE_WHERE,
  SessionSubstantiveAlias,
  sessionSubstantiveSql,
} from "@/app/agent-sessions/service/session-substantive-predicate";
import {
  emitCostEstimateDivergence,
  emitCrossOrgProjectAssignees,
  emitDualLedgerBranches,
  emitEnrichmentPendingPrs,
  emitEnrichmentPendingSessions,
  emitIntegrationTokensUnencrypted,
  emitLinesFilesMismatch,
  emitOffVocabularyArtifactStatuses,
  emitUnbranchedPrs,
  emitUnpricedTokenSessions,
  emitZeroCostBranches,
  emitZeroCostSessions,
  emitZeroEstimateWithReportedCost,
} from "@/lib/observability/data-invariant-metrics";
import { emitSessionMeshImpactEvidenceCensus } from "@/lib/observability/session-mesh-impact-evidence";
import {
  linesFilesContradictionWhere,
  unbranchedPullRequestWhere,
  unenrichedPullRequestWhere,
} from "@/lib/pull-request-invariant-audit-population";
import {
  checkOffVocabularyArtifactStatuses,
  type OffVocabularyArtifactStatuses,
} from "./artifact-status-conformance";
import { checkCrossOrgProjectAssignees } from "./cross-org-project-assignees";
import {
  checkIntegrationTokenEncryption,
  type IntegrationTokenEncryptionBacklog,
} from "./integration-token-encryption";
import { checkSessionMeshImpactEvidence } from "./session-mesh-impact-evidence";

const MAX_SAMPLE_IDS = 10;

const ZERO_OR_UNKNOWN_COST_WHERE: Prisma.SessionDetailWhereInput = {
  OR: [
    { estimatedCost: null },
    { estimatedCost: { equals: new Prisma.Decimal(0) } },
  ],
};

function zeroOrUnknownCostSql(alias: string): Prisma.Sql {
  return Prisma.sql`(${Prisma.raw(alias)}.estimated_cost = 0 OR ${Prisma.raw(alias)}.estimated_cost IS NULL)`;
}

const COST_DIVERGENCE_RATIO = 0.5;

export type InvariantCheckResult = {
  count: number;
  sampleIds: string[];
};

export type UnpricedTokenSessions = {
  count: number;
  byModel: Array<{ model: string; sessionCount: number }>;
};

export type AuditResults = {
  zeroCostSessions: InvariantCheckResult;
  zeroCostBranches: InvariantCheckResult;
  unbranchedPrs: InvariantCheckResult;
  linesFilesMismatch: InvariantCheckResult;
  zeroEstimateWithReportedCost: InvariantCheckResult;
  crossOrgProjectAssignees: InvariantCheckResult;
  sessionMeshImpactEvidence: InvariantCheckResult;
  dualLedgerBranches: number;
  costEstimateDivergence: number;
  enrichmentPendingSessions: number;
  enrichmentPendingPrs: number;
  unpricedTokenSessions: UnpricedTokenSessions;
  offVocabularyArtifactStatuses: OffVocabularyArtifactStatuses;
  integrationTokenEncryption: IntegrationTokenEncryptionBacklog;
  totalViolations: number;
};

export const VIOLATION_CHECK_KEYS = [
  "zeroCostSessions",
  "zeroCostBranches",
  "unbranchedPrs",
  "linesFilesMismatch",
  "zeroEstimateWithReportedCost",
  "crossOrgProjectAssignees",
  "sessionMeshImpactEvidence",
] as const;

export function formatViolationCounts(results: AuditResults): string {
  return VIOLATION_CHECK_KEYS.map((key) => `${key}=${results[key].count}`).join(
    " "
  );
}

const meteredModes = [...METERED_BILLING_MODES];
const subscriptionModes = [...SUBSCRIPTION_BILLING_MODES];

export async function auditDataInvariants(): Promise<AuditResults> {
  const zeroCostSessions = await checkZeroCostMeteredSessions();
  const zeroCostBranches = await checkZeroCostMeteredBranches();
  const unbranchedPrs = await checkUnbranchedPrs();
  const linesFilesMismatch = await checkLinesFilesMismatch();
  const zeroEstimateWithReportedCost =
    await checkZeroEstimateWithReportedCost();
  const dualLedgerBranches = await checkDualLedgerBranches();
  const costEstimateDivergence = await checkCostEstimateDivergence();
  const enrichmentPendingSessions = await checkEnrichmentPendingSessions();
  const enrichmentPendingPrs = await checkEnrichmentPendingPrs();
  const unpricedTokenSessions = await checkUnpricedTokenBearingSessions();
  const offVocabularyArtifactStatuses =
    await checkOffVocabularyArtifactStatuses();
  const integrationTokenEncryption = await checkIntegrationTokenEncryption();
  const crossOrgProjectAssignees =
    await checkCrossOrgProjectAssignees(MAX_SAMPLE_IDS);
  const sessionMeshImpactEvidence =
    await checkSessionMeshImpactEvidence(MAX_SAMPLE_IDS);

  emitZeroCostSessions(zeroCostSessions.count, zeroCostSessions.sampleIds);
  emitZeroCostBranches(zeroCostBranches.count, zeroCostBranches.sampleIds);
  emitUnbranchedPrs(unbranchedPrs.count, unbranchedPrs.sampleIds);
  emitLinesFilesMismatch(
    linesFilesMismatch.count,
    linesFilesMismatch.sampleIds
  );
  emitZeroEstimateWithReportedCost(
    zeroEstimateWithReportedCost.count,
    zeroEstimateWithReportedCost.sampleIds
  );
  emitDualLedgerBranches(dualLedgerBranches);
  emitCostEstimateDivergence(costEstimateDivergence);
  emitEnrichmentPendingSessions(enrichmentPendingSessions);
  emitEnrichmentPendingPrs(enrichmentPendingPrs);
  emitUnpricedTokenSessions(
    unpricedTokenSessions.count,
    unpricedTokenSessions.byModel
  );
  emitOffVocabularyArtifactStatuses(
    offVocabularyArtifactStatuses.count,
    offVocabularyArtifactStatuses.byStatus
  );
  emitIntegrationTokensUnencrypted(
    integrationTokenEncryption.unencrypted,
    integrationTokenEncryption.byOwner
  );
  emitCrossOrgProjectAssignees(
    crossOrgProjectAssignees.count,
    crossOrgProjectAssignees.sampleIds
  );
  emitSessionMeshImpactEvidenceCensus(
    sessionMeshImpactEvidence.count,
    sessionMeshImpactEvidence.sampleIds
  );

  const checks = {
    zeroCostSessions,
    zeroCostBranches,
    unbranchedPrs,
    linesFilesMismatch,
    zeroEstimateWithReportedCost,
    dualLedgerBranches,
    costEstimateDivergence,
    enrichmentPendingSessions,
    enrichmentPendingPrs,
    unpricedTokenSessions,
    offVocabularyArtifactStatuses,
    integrationTokenEncryption,
    crossOrgProjectAssignees,
    sessionMeshImpactEvidence,
  };

  return {
    ...checks,
    totalViolations: VIOLATION_CHECK_KEYS.reduce(
      (total, key) => total + checks[key].count,
      0
    ),
  };
}

export function checkZeroCostMeteredSessions(): Promise<InvariantCheckResult> {
  return withDb(async (db) => {
    const where: Prisma.SessionDetailWhereInput = {
      billingMode: { in: meteredModes },

      AND: [
        SESSION_PRICEABLE_WHERE,
        ZERO_OR_UNKNOWN_COST_WHERE,
        NOT_ERROR_ENDED_WITHOUT_USAGE_WHERE,
      ],
    };

    const [count, samples] = await Promise.all([
      db.sessionDetail.count({ where }),
      db.sessionDetail.findMany({
        where,
        select: { artifactId: true },
        take: MAX_SAMPLE_IDS,
      }),
    ]);

    return {
      count,
      sampleIds: samples.map((s) => s.artifactId),
    };
  });
}

function checkZeroCostMeteredBranches(): Promise<InvariantCheckResult> {
  const alias = SessionSubstantiveAlias.SessionDetail;

  const where = Prisma.sql`
    WHERE al.link_type = 'RELATES_TO'
      AND sd.billing_mode IN (${Prisma.join(meteredModes)})
      AND ${zeroOrUnknownCostSql("sd")}
      AND ${sessionSubstantiveSql(
        alias,

        SESSION_PRICEABLE_SIGNALS
      )}
      AND ${notErrorEndedWithoutUsageSql(alias)}
  `;

  return withDb(async (db) => {
    const rows = await db.$queryRaw<
      Array<{ branch_artifact_id: string; session_count: bigint }>
    >`
      SELECT al.target_id AS branch_artifact_id, COUNT(*) AS session_count
      FROM session_detail sd
      JOIN artifact_links al ON al.source_id = sd.artifact_id
      JOIN artifacts a ON a.id = al.target_id AND a.type = 'BRANCH'
      ${where}
      GROUP BY al.target_id
      LIMIT ${MAX_SAMPLE_IDS}
    `;

    const sampleIds = rows.map((r) => r.branch_artifact_id);

    let count = sampleIds.length;
    if (count === MAX_SAMPLE_IDS) {
      const [{ total }] = await db.$queryRaw<Array<{ total: bigint }>>`
        SELECT COUNT(DISTINCT al.target_id) AS total
        FROM session_detail sd
        JOIN artifact_links al ON al.source_id = sd.artifact_id
        JOIN artifacts a ON a.id = al.target_id AND a.type = 'BRANCH'
        ${where}
      `;
      count = Number(total);
    }

    return { count, sampleIds };
  });
}

function checkUnbranchedPrs(): Promise<InvariantCheckResult> {
  return withDb(async (db) => {
    const where = unbranchedPullRequestWhere();

    const [count, samples] = await Promise.all([
      db.pullRequestDetail.count({ where }),
      db.pullRequestDetail.findMany({
        where,
        select: { id: true },
        take: MAX_SAMPLE_IDS,
      }),
    ]);

    return {
      count,
      sampleIds: samples.map((s) => s.id),
    };
  });
}

function checkLinesFilesMismatch(): Promise<InvariantCheckResult> {
  return withDb(async (db) => {
    const where = linesFilesContradictionWhere();

    const [count, samples] = await Promise.all([
      db.pullRequestDetail.count({ where }),
      db.pullRequestDetail.findMany({
        where,
        select: { id: true },
        take: MAX_SAMPLE_IDS,
      }),
    ]);

    return {
      count,
      sampleIds: samples.map((s) => s.id),
    };
  });
}

function checkZeroEstimateWithReportedCost(): Promise<InvariantCheckResult> {
  return withDb(async (db) => {
    const where: Prisma.SessionDetailWhereInput = {
      authoritativeCostUsd: { gt: new Prisma.Decimal(0) },
      AND: [ZERO_OR_UNKNOWN_COST_WHERE],
    };

    const [count, samples] = await Promise.all([
      db.sessionDetail.count({ where }),
      db.sessionDetail.findMany({
        where,
        select: { artifactId: true },
        take: MAX_SAMPLE_IDS,
      }),
    ]);

    return {
      count,
      sampleIds: samples.map((s) => s.artifactId),
    };
  });
}

function checkDualLedgerBranches(): Promise<number> {
  return withDb(async (db) => {
    const [{ count }] = await db.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count
      FROM (
        SELECT al.target_id
        FROM session_detail sd
        JOIN artifact_links al ON al.source_id = sd.artifact_id
        JOIN artifacts a ON a.id = al.target_id AND a.type = 'BRANCH'
        WHERE al.link_type = 'RELATES_TO'
          AND sd.billing_mode IS NOT NULL
        GROUP BY al.target_id
        HAVING
          COUNT(*) FILTER (WHERE sd.billing_mode IN (${Prisma.join(subscriptionModes)})) > 0
          AND COUNT(*) FILTER (WHERE sd.billing_mode IN (${Prisma.join(meteredModes)})) > 0
      ) AS dual
    `;
    return Number(count);
  });
}

function checkCostEstimateDivergence(): Promise<number> {
  return withDb(async (db) => {
    const [{ count }] = await db.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count
      FROM session_detail sd
      WHERE sd.authoritative_cost_usd IS NOT NULL
        AND sd.authoritative_cost_usd > 0
        AND sd.estimated_cost IS NOT NULL
        AND sd.estimated_cost > 0
        AND ABS(sd.estimated_cost - sd.authoritative_cost_usd)
              / sd.authoritative_cost_usd > ${COST_DIVERGENCE_RATIO}
    `;
    return Number(count);
  });
}

function checkEnrichmentPendingSessions(): Promise<number> {
  return withDb(async (db) => {
    const [{ count }] = await db.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count
      FROM session_detail sd
      JOIN artifacts a ON a.id = sd.artifact_id AND a.type = 'SESSION'
      WHERE NOT EXISTS (
        SELECT 1 FROM artifact_links al
        JOIN artifacts target_a ON target_a.id = al.target_id AND target_a.type = 'BRANCH'
        WHERE al.source_id = sd.artifact_id
          AND al.link_type = 'RELATES_TO'
      )
    `;
    return Number(count);
  });
}

function checkEnrichmentPendingPrs(): Promise<number> {
  return withDb((db) =>
    db.pullRequestDetail.count({ where: unenrichedPullRequestWhere() })
  );
}

function checkUnpricedTokenBearingSessions(): Promise<UnpricedTokenSessions> {
  return withDb(async (db) => {
    const [byModelRows, [{ total }]] = await Promise.all([
      db.$queryRaw<Array<{ model: string; session_count: bigint }>>`
        SELECT tu.model AS model, COUNT(DISTINCT sd.artifact_id) AS session_count
        FROM session_detail sd
        JOIN agent_session_token_usage tu ON tu.agent_session_id = sd.artifact_id
        WHERE sd.estimated_cost IS NULL
        GROUP BY tu.model
        ORDER BY session_count DESC, tu.model ASC
        LIMIT ${MAX_SAMPLE_IDS}
      `,
      db.$queryRaw<Array<{ total: bigint }>>`
        SELECT COUNT(*) AS total
        FROM session_detail sd
        WHERE sd.estimated_cost IS NULL
          AND EXISTS (
            SELECT 1 FROM agent_session_token_usage tu
            WHERE tu.agent_session_id = sd.artifact_id
          )
      `,
    ]);

    return {
      count: Number(total),
      byModel: byModelRows.map((row) => ({
        model: row.model,
        sessionCount: Number(row.session_count),
      })),
    };
  });
}

const NOT_ERROR_ENDED_WITHOUT_USAGE_WHERE: Prisma.SessionDetailWhereInput = {
  OR: [
    { endsWithError: null },
    { endsWithError: false },
    SESSION_TOKEN_USAGE_WHERE,
  ],
};

function notErrorEndedWithoutUsageSql(
  alias: SessionSubstantiveAlias
): Prisma.Sql {
  return Prisma.sql`(${Prisma.raw(alias)}.ends_with_error IS NOT TRUE OR ${sessionSubstantiveSql(alias, SESSION_TOKEN_USAGE_SIGNALS)})`;
}
