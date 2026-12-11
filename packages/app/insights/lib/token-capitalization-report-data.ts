import type {
  TokenCapitalizationArtifact,
  TokenCapitalizationProject,
  TokenCapitalizationReportResponse,
  TokenCapitalizationUsageRow,
} from "@repo/api/src/types/token-capitalization";
import {
  type ReportActivity,
  type ReportArtifact,
  ReportCostBasis,
  type ReportData,
  type ReportFilters,
  type ReportProject,
  ReportUsageGrain,
  Treatment,
} from "../components/token-capitalization/report-model";
import { REPORT_POLICY } from "../components/token-capitalization/report-policy";

export function toTokenCapitalizationReportData(
  response: TokenCapitalizationReportResponse
): ReportData {
  const artifactsBySession = new Map<string, string[]>();
  for (const link of response.sessionArtifacts) {
    const ids = artifactsBySession.get(link.sessionId) ?? [];
    ids.push(link.artifactId);
    artifactsBySession.set(link.sessionId, ids);
  }
  const artifactKinds = new Map(
    response.artifacts.map((artifact) => [artifact.id, artifact.kind])
  );
  return {
    ...REPORT_POLICY,
    costBasis: ReportCostBasis.Estimated,
    usageGrain: ReportUsageGrain.RecordedUsageEvent,
    asOf: response.asOf,
    periodEnd: response.windowEnd.slice(0, 10),
    windowEndAt: response.windowEnd,
    activities: response.usage.map((row) =>
      toActivity(row, artifactsBySession.get(row.sessionId) ?? [])
    ),
    projects: response.projects.map(toProject),
    artifacts: response.artifacts.map(toArtifact),
    sessionArtifactLinks: response.sessionArtifacts.map((link) => ({
      id: `${link.sessionId}|${link.artifactId}`,
      sessionId: link.sessionId,
      artifactId: link.artifactId,
      status: link.provenTokens > 0 ? "proven" : "estimated",
      method: "allocation",
      relation: artifactKinds.get(link.artifactId) ?? "",
      observedAt: link.lastAllocatedAt,
    })),
    epics: [],
    tickets: [],
    milestones: [],
    activityClassifications: [],
    costAttributions: [],
    recognitionEvidence: [],
    financeReviews: [],
    mappings: [],
    sharedFees: [],
    prepaids: [],
  };
}

export function windowedReportFilters(
  filters: ReportFilters,
  response: Pick<TokenCapitalizationReportResponse, "windowStart" | "windowEnd">
): ReportFilters {
  return {
    ...filters,
    range: "custom",
    startAt: response.windowStart.slice(0, 19),
    endAt: response.windowEnd.slice(0, 19),
  };
}

function toActivity(
  row: TokenCapitalizationUsageRow,
  relatedArtifactIds: string[]
): ReportActivity {
  return {
    id: row.id,
    turnId: row.id,
    sessionId: row.sessionId,
    projectId: row.projectId,
    epicId: null,
    ticketId: null,
    milestoneId: null,
    usageTimestamp: row.firstEventAt,
    lastUsageTimestamp: row.lastEventAt,
    date: row.firstEventAt.slice(0, 10),
    actor: row.actorName ?? "Not recorded",
    ...(row.actorId ? { sourceUserId: row.actorId } : {}),
    ...(row.repositoryFullName ? { repoFullName: row.repositoryFullName } : {}),
    model: row.model,
    provider: "Not recorded",
    phase: row.phase ?? "Not classified",
    activityCode: null,
    description: row.sessionName ?? row.sessionId,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    cachedTokens: row.cacheReadTokens,
    cacheWriteTokens: row.cacheWriteTokens,
    costCents:
      row.estimatedCostUsd === null ? null : row.estimatedCostUsd * 100,
    ...(row.estimatedCostUsd === null
      ? {}
      : { sourceCostUsdEstimated: row.estimatedCostUsd }),
    usageEventCount: row.eventCount,
    treatment: Treatment.Review,
    rationale:
      "No finance treatment decision was captured. Estimated usage cost remains unreviewed.",
    evidence: "",
    reviewedBy: null,
    reviewedAt: null,
    artifactIds: [],
    relatedArtifactIds,
    billingId: null,
    arrangement: null,
  };
}

function toProject(project: TokenCapitalizationProject): ReportProject {
  return {
    id: project.id,
    name: project.name,
    team: project.teamName,
    costCenter: null,
    assetCode: null,
    authorizedAt: null,
    requirementsAt: null,
    uncertaintyResolvedAt: null,
    readyAt: null,
    authorizationArtifactId: null,
    artifactIds: [],
  };
}

function toArtifact(artifact: TokenCapitalizationArtifact): ReportArtifact {
  return {
    id: artifact.id,
    kind: artifact.kind,
    title: artifact.title,
    ...(artifact.slug ? { key: artifact.slug } : {}),
    content: null,
    version: null,
    updatedAt: null,
  };
}
