import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  DOCUMENT_COST_SUBTYPES,
  type DocumentCost,
  type DocumentCostScope,
  type DocumentCostsRequest,
  type DocumentCostsResponse,
  type DocumentCostWindow,
  documentCostsResponseSchema,
} from "@repo/api/src/types/document-costs";
import { type Prisma, withDb } from "@repo/database";
import {
  type ForeignOrganizationSession,
  ForeignOrganizationSessionError,
} from "@/app/agent-sessions/service/attribution/session-allocation-copies";
import {
  DOCUMENT_COST_ATTRIBUTION_CONTRACT_VERSION,
  readDocumentWritingEvidence,
  type SessionShares,
} from "./document-cost-allocation";
import {
  aggregateCostTrendlines,
  type CopyShare,
  costTrendlinesOf,
  type DocumentCostCoverageSummary,
  type DocumentCostPopulation,
  foldDocumentCost,
  foldDocumentTrendline,
  foldLogicalSessionShare,
  InvalidCostEvidenceReason,
  reportInvalidCostEvidence,
  summarizeCostCoverage,
  unknownTrendline,
} from "./document-cost-coverage";
import {
  readScopedCostCensus,
  readScopedCostDailyCensus,
} from "./document-cost-scoped-statement";
import { readStoredSessionShares } from "./document-cost-stored-shares";

export const documentCostService = {
  read(
    organizationId: string,
    request: Omit<DocumentCostsRequest, "scope">
  ): Promise<DocumentCostsResponse> {
    return readCostBatch(organizationId, request, new Date());
  },

  readPopulation(
    organizationId: string,
    request: DocumentCostsRequest,
    artifactIds: readonly string[],
    now: Date
  ): Promise<DocumentCostsResponse> {
    return readScopedCosts(organizationId, request, now, artifactIds);
  },

  readSessionShares: readDocumentSessionShares,

  readAggregate(
    organizationId: string,
    request: DocumentCostsRequest,
    populationSql: Prisma.Sql,
    now: Date
  ): Promise<DocumentCostsResponse> {
    return readAggregateCosts(organizationId, request, populationSql, now);
  },
};

export function aggregatesFromPredicate(
  scope: DocumentCostScope | undefined
): boolean {
  return scope !== undefined && scope.artifactIds === undefined;
}

async function readAggregateCosts(
  organizationId: string,
  request: DocumentCostsRequest,
  populationSql: Prisma.Sql,
  now: Date
): Promise<DocumentCostsResponse> {
  const { summary, foreignWriterCount, foreignPointerCount } =
    await readScopedCostCensus(organizationId, populationSql, request);
  const days = await readScopedCostDailyCensus(
    organizationId,
    populationSql,
    now
  );
  failOnForeignOrganization(organizationId, [
    [InvalidCostEvidenceReason.ForeignOrganizationWriter, foreignWriterCount],
    [
      InvalidCostEvidenceReason.ForeignOrganizationCopyPointer,
      foreignPointerCount,
    ],
  ]);
  return documentCostsResponseSchema.parse({
    artifacts: [],
    attributionContractVersion: DOCUMENT_COST_ATTRIBUTION_CONTRACT_VERSION,
    trendlines: costTrendlinesOf(now, days),
    ...costSummaryResponseFields(summary),
  });
}

function costSummaryResponseFields(summary: DocumentCostCoverageSummary) {
  return {
    coverage: summary.coverage,
    ...optionalCost("totalEstimatedCost", summary.total),
    ...optionalCost("medianEstimatedCost", summary.median),
    ...optionalCost(
      "measuredSubsetTotalEstimatedCost",
      summary.measuredSubsetTotal
    ),
    ...optionalCost(
      "measuredSubsetMedianEstimatedCost",
      summary.measuredSubsetMedian
    ),
  };
}

async function readCostBatch(
  organizationId: string,
  request: DocumentCostsRequest,
  now: Date
): Promise<DocumentCostsResponse> {
  const evidence = await collectCostEvidence(organizationId, request);
  await allocateWriters(organizationId, request, now, evidence);
  foldDocuments(evidence);
  return documentCostsResponseSchema.parse({
    attributionContractVersion: DOCUMENT_COST_ATTRIBUTION_CONTRACT_VERSION,
    trendlines: aggregateEvidenceTrendlines(now, evidence),
    sessionCosts: legacySessionCostRows(evidence),
    artifacts: artifactCostRows(evidence),
    ...costSummaryFields(evidence),
  });
}

async function readScopedCosts(
  organizationId: string,
  request: DocumentCostsRequest,
  now: Date,
  artifactIds: readonly string[]
): Promise<DocumentCostsResponse> {
  const ids = [...artifactIds];
  const population = await collectCostEvidence(
    organizationId,
    {
      artifactIds: ids,
      startDate: request.startDate,
      endDate: request.endDate,
    },
    ids
  );
  await allocateWriters(organizationId, request, now, population);
  foldDocuments(population);
  return documentCostsResponseSchema.parse({
    artifacts: artifactCostRows(population),
    sessionCosts: legacySessionCostRows(population),
    attributionContractVersion: DOCUMENT_COST_ATTRIBUTION_CONTRACT_VERSION,
    trendlines: aggregateEvidenceTrendlines(now, population),
    ...costSummaryFields(population),
  });
}

async function collectCostEvidence(
  organizationId: string,
  request: DocumentCostsRequest,
  scopedArtifactIds?: string[]
): Promise<CostEvidence> {
  const artifacts = scopedArtifactIds
    ? scopedArtifactIds.map((id) => ({ id }))
    : await withDb((db) =>
        db.artifact.findMany({
          where: {
            organizationId,
            id: { in: [...new Set(request.artifactIds)] },
            type: ArtifactType.Document,
            subtype: { in: [...DOCUMENT_COST_SUBTYPES] },
          },
          select: { id: true },
        })
      );
  const artifactIds = artifacts.map((artifact) => artifact.id);
  const writing = await readWritingEvidenceOrReport(
    organizationId,
    artifactIds
  );
  const sessionsByArtifact = new Map(
    artifactIds.map((id) => [
      id,
      writing.writersByArtifact.get(id) ?? new Set<string>(),
    ])
  );
  const evidence = emptyCostEvidence(
    artifactIds,
    sessionsByArtifact,
    writing.logicalSessionByRecord
  );
  for (const artifactId of writing.unattributedArtifactIds) {
    evidence.unattributed.add(artifactId);
  }
  return evidence;
}

async function allocateWriters(
  organizationId: string,
  window: DocumentCostWindow,
  now: Date,
  evidence: CostEvidence
) {
  evidence.shares = await readStoredSessionShares(
    organizationId,
    populationSessionIds(evidence),
    evidence.artifactIds,
    window,
    now
  );
}

function foldDocuments(evidence: CostEvidence) {
  for (const artifactId of evidence.artifactIds) {
    const logicalSessions = logicalSessionRecords(evidence, artifactId);
    const logicalShare = (
      logicalId: string,
      day: number | typeof WINDOW_TOTAL
    ) =>
      foldLogicalSessionShare(
        (logicalSessions.get(logicalId) ?? []).map((record) =>
          sessionShare(evidence, record, artifactId, day)
        )
      );
    const unattributed = evidence.unattributed.has(artifactId);
    evidence.documentCosts.set(
      artifactId,
      unattributed
        ? undefined
        : foldDocumentCost(logicalSessions.keys(), (logicalId) =>
            logicalShare(logicalId, WINDOW_TOTAL)
          )
    );
    evidence.documentTrends.set(
      artifactId,
      unattributed
        ? unknownTrendline()
        : foldDocumentTrendline(logicalSessions.keys(), logicalShare)
    );
  }
}

function sessionShare(
  evidence: CostEvidence,
  sessionId: string,
  artifactId: string,
  day: number | typeof WINDOW_TOTAL
): CopyShare {
  const windows = evidence.shares.get(sessionId);
  if (!windows) {
    return;
  }
  const shares = windows[day === WINDOW_TOTAL ? 0 : day + 1];
  const share = shares.get(artifactId);
  return share === undefined ? 0 : share;
}

function failOnForeignOrganization(
  organizationId: string,
  counts: readonly (readonly [ForeignOrganizationSession, number])[]
) {
  for (const [reason, foreignRecordCount] of counts) {
    if (foreignRecordCount > 0) {
      reportInvalidCostEvidence(organizationId, { reason, foreignRecordCount });
      throw new ForeignOrganizationSessionError(reason, foreignRecordCount);
    }
  }
}

async function readWritingEvidenceOrReport(
  organizationId: string,
  artifactIds: readonly string[]
) {
  try {
    return await readDocumentWritingEvidence(organizationId, artifactIds);
  } catch (error) {
    if (error instanceof ForeignOrganizationSessionError) {
      reportInvalidCostEvidence(organizationId, {
        reason: error.reason,
        foreignRecordCount: error.count,
      });
    }
    throw error;
  }
}

function emptyCostEvidence(
  artifactIds: string[],
  sessionsByArtifact: Map<string, Set<string>>,
  logicalSessionByRecord: Map<string, string>
): CostEvidence {
  return {
    artifactIds,
    sessionsByArtifact,
    logicalSessionByRecord,
    unattributed: new Set(),
    shares: new Map(),
    documentCosts: new Map(),
    documentTrends: new Map(),
  };
}

function aggregateEvidenceTrendlines(now: Date, evidence: CostEvidence) {
  return aggregateCostTrendlines(now, evidence, evidence.documentTrends);
}

function populationSessionIds(population: DocumentCostPopulation): string[] {
  return [
    ...new Set(
      population.artifactIds.flatMap((id) => [
        ...(population.sessionsByArtifact.get(id) ?? []),
      ])
    ),
  ];
}

function artifactCostRows(evidence: CostEvidence): DocumentCost[] {
  return evidence.artifactIds.map((artifactId) => {
    const totalEstimatedCost = evidence.documentCosts.get(artifactId);
    return {
      artifactId,
      ...(totalEstimatedCost === undefined ? {} : { totalEstimatedCost }),
      trendline: evidence.documentTrends.get(artifactId) ?? unknownTrendline(),
    };
  });
}

function legacySessionCostRows(evidence: CostEvidence) {
  return artifactCostRows(evidence).map((row) => ({
    sessionId: row.artifactId,
    trendline: row.trendline,
    ...(row.totalEstimatedCost === undefined
      ? {}
      : { totalEstimatedCost: row.totalEstimatedCost }),
  }));
}

function optionalCost<K extends OptionalCostKey>(
  key: K,
  value: number | null
): Partial<Pick<DocumentCostsResponse, K>> {
  if (value === null) {
    return {};
  }
  const field: Partial<Pick<DocumentCostsResponse, OptionalCostKey>> = {};
  field[key] = value;
  return field;
}

type OptionalCostKey =
  | "totalEstimatedCost"
  | "medianEstimatedCost"
  | "measuredSubsetTotalEstimatedCost"
  | "measuredSubsetMedianEstimatedCost";

type CostEvidence = DocumentCostPopulation & {
  logicalSessionByRecord: Map<string, string>;
  unattributed: Set<string>;
  shares: SessionShares;
  documentCosts: Map<string, number | undefined>;
  documentTrends: Map<string, (number | null)[]>;
};

const WINDOW_TOTAL = "window";

function costSummaryFields(population: CostEvidence) {
  return costSummaryResponseFields(
    summarizeCostCoverage(population, (artifactId) =>
      population.documentCosts.get(artifactId)
    )
  );
}

async function readDocumentSessionShares(
  organizationId: string,
  documentId: string
): Promise<DocumentSessionShares | null> {
  const now = new Date();
  const evidence = await collectCostEvidence(organizationId, {
    artifactIds: [documentId],
  });
  if (!evidence.artifactIds.includes(documentId)) {
    return null;
  }
  await allocateWriters(organizationId, {}, now, evidence);
  foldDocuments(evidence);
  const records = evidence.sessionsByArtifact.get(documentId) ?? new Set();
  return {
    totalUsd: evidence.documentCosts.get(documentId),
    shareByRecord: new Map(
      [...records].map((record) => [
        record,
        sessionShare(evidence, record, documentId, WINDOW_TOTAL),
      ])
    ),
  };
}

export type DocumentSessionShares = {
  totalUsd: number | undefined;
  shareByRecord: Map<string, CopyShare>;
};

function logicalSessionRecords(
  evidence: CostEvidence,
  artifactId: string
): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const record of evidence.sessionsByArtifact.get(artifactId) ?? []) {
    const logicalId = evidence.logicalSessionByRecord.get(record) ?? record;
    const group = groups.get(logicalId);
    if (group) {
      group.push(record);
    } else {
      groups.set(logicalId, [record]);
    }
  }
  return groups;
}
