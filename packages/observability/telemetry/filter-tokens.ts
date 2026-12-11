export const FilterToken = {
  SessionIngestionStaleness: "session.ingestion.staleness",
  SessionIngestionStalledOrgs: "session.ingestion.stalled_orgs",
  SessionIngestionActiveOrgs: "session.ingestion.active_orgs",
  SessionFleetTotalSessions: "session.fleet.total_sessions",
  SessionFleetTotalOrgs: "session.fleet.total_orgs",
  InsightsDashboardSectionLatency: "insights.dashboard.section_latency",
  InsightsDashboardSectionLatencySuppressed:
    "insights.dashboard.section_latency_suppressed",
  GitHubDeliveryCoverageRepoTick: "api.github.delivery_coverage.repo_tick",
  DataInvariantZeroCostSessions: "data.invariant.zero_cost_sessions",
  DataInvariantZeroCostBranches: "data.invariant.zero_cost_branches",
  DataInvariantUnbranchedPrs: "data.invariant.unbranched_prs",
  DataInvariantLinesFilesMismatch: "data.invariant.lines_files_mismatch",
  DataInvariantZeroEstimateWithReportedCost:
    "data.invariant.zero_estimate_with_reported_cost",
  DataInvariantDualLedgerBranches: "data.invariant.dual_ledger_branches",
  DataInvariantCostEstimateDivergence:
    "data.invariant.cost_estimate_divergence",
  DataInvariantEnrichmentPendingSessions:
    "data.invariant.enrichment_pending_sessions",
  DataInvariantEnrichmentPendingPrs: "data.invariant.enrichment_pending_prs",
  DataInvariantUnpricedTokenSessions: "data.invariant.unpriced_token_sessions",
  DataInvariantOffVocabularyArtifactStatuses:
    "data.invariant.off_vocabulary_artifact_statuses",
  DataInvariantIntegrationTokensUnencrypted:
    "data.invariant.integration_tokens_unencrypted",
  DataInvariantCrossOrgProjectAssignees:
    "data.invariant.cross_org_project_assignees",
  DataInvariantSessionMeshImpactEvidence:
    "data.invariant.session_mesh_impact_evidence",
  PenseroBackfillRun: "pensero.backfill.run",
  PenseroBackfillDayFailed: "pensero.backfill.day_failed",
  PenseroBackfillDegraded: "pensero.backfill.degraded",
} as const;

export type FilterToken = (typeof FilterToken)[keyof typeof FilterToken];
