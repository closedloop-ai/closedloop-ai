import { exportColumn as column } from "./report-export-helpers";
import { ReportExportCellKind as CellKind } from "./report-export-types";
import { ReportGrouping } from "./report-model";

export const windowColumns = [
  column(
    "windowStartAt",
    "Selected window start UTC (inclusive)",
    CellKind.Datetime
  ),
  column(
    "windowEndAt",
    "Selected window end UTC (exclusive)",
    CellKind.Datetime
  ),
];

export const measurementColumns = [
  column("turnCount", "Included usage records", CellKind.Number),
  column("sessionCount", "Included distinct sessions", CellKind.Number),
  column("inputTokens", "Included input tokens", CellKind.Number),
  column("outputTokens", "Included output tokens", CellKind.Number),
  column(
    "cachedTokens",
    "Included cache-read tokens (as recorded)",
    CellKind.Number
  ),
  column("cacheWriteTokens", "Included cache-write tokens", CellKind.Number),
  column("totalTokens", "Included total tokens", CellKind.Number),
  column("costCents", "Included cost converted to cents", CellKind.Decimal),
  column("costUsd", "Included service cost (USD)", CellKind.Currency),
  column(
    "capitalizableUsd",
    "Finance-reviewed capitalizable cost (USD)",
    CellKind.Currency
  ),
  column(
    "expenseUsd",
    "Finance-reviewed expense cost (USD)",
    CellKind.Currency
  ),
  column("reviewUsd", "Needs-review cost (USD)", CellKind.Currency),
  column(
    "firstIncludedAt",
    "First included usage timestamp UTC",
    CellKind.Datetime
  ),
  column(
    "lastIncludedAt",
    "Last included usage timestamp UTC",
    CellKind.Datetime
  ),
];

export const hierarchyColumns = [
  column("team", "Team"),
  column("projectId", "Project source ID"),
  column("projectName", "Project name"),
  column("costCenter", "Cost center"),
  column("assetCode", "Software asset code"),
  column("epicId", "Epic source ID"),
  column("epicName", "Epic name"),
  column("ticketId", "Ticket source ID"),
  column("ticketName", "Ticket name"),
  column("milestoneId", "Milestone source ID"),
  column("milestoneName", "Milestone name"),
];

export const groupSheetNames = {
  [ReportGrouping.Team]: "Teams",
  [ReportGrouping.Project]: "Projects",
  [ReportGrouping.Epic]: "Epics",
  [ReportGrouping.Ticket]: "Tickets",
  [ReportGrouping.Milestone]: "Milestones",
};

export const classificationColumns = [
  column("id", "Classification source ID"),
  column("turnId", "Turn source ID"),
  column("phase", "Classified activity phase"),
  column("activityCode", "Stable activity code"),
  column("classifiedBy", "Classification actor"),
  column("classifiedAt", "Classification recorded at", CellKind.Datetime),
  column("artifactIds", "Supporting artifact source IDs"),
];

export const attributionColumns = [
  column("id", "Cost-attribution source ID"),
  column("turnId", "Turn source ID"),
  column("projectId", "Attributed project source ID"),
  column("method", "Direct attribution method"),
  column("arrangement", "Contract and pricing arrangement"),
  column("billingId", "Billing source ID"),
  column("incurredAt", "Service incurred at", CellKind.Datetime),
  column("costCents", "Source cost cents", CellKind.Number),
  column("costUsd", "Attributed cost (USD)", CellKind.Currency),
  column("attributedBy", "Attribution actor"),
  column("attributedAt", "Attribution recorded at", CellKind.Datetime),
  column("artifactIds", "Supporting artifact source IDs"),
];

export const recognitionColumns = [
  column("id", "Recognition-evidence source ID"),
  column("projectId", "Project source ID"),
  column("component", "Software component"),
  column("intendedFunction", "Intended function"),
  column("scopeBasis", "Internal-use software scope basis"),
  column("policyBasis", "Accounting basis"),
  column("policyEffectiveFrom", "Policy effective from", CellKind.Date),
  column(
    "preliminaryCompletedAt",
    "Preliminary project stage completed",
    CellKind.Datetime
  ),
  column(
    "managementAuthorizedAt",
    "Management authorization",
    CellKind.Datetime
  ),
  column("fundingCommittedAt", "Funding commitment", CellKind.Datetime),
  column(
    "probableCompletionAssessedAt",
    "Probable completion assessed",
    CellKind.Datetime
  ),
  column("probableCompletion", "Probable completion conclusion"),
  column(
    "performanceRequirementsAt",
    "Performance requirements established",
    CellKind.Datetime
  ),
  column(
    "applicationDevelopmentStartedAt",
    "Application development stage started",
    CellKind.Datetime
  ),
  column(
    "capitalizationStartAt",
    "Supported capitalization start",
    CellKind.Datetime
  ),
  column(
    "substantialTestingCompletedAt",
    "Substantial testing completed",
    CellKind.Datetime
  ),
  column("readyForUseAt", "Ready for intended use", CellKind.Datetime),
  column(
    "capitalizationEndAt",
    "Supported capitalization end",
    CellKind.Datetime
  ),
  column("approvedBy", "Recognition assessment approver"),
  column("approvedAt", "Recognition assessment approved at", CellKind.Datetime),
  column("artifactIds", "Supporting artifact source IDs"),
];

export const reviewColumns = [
  column("id", "Finance-review source ID"),
  column("turnId", "Turn source ID"),
  column("classificationId", "Classification source ID"),
  column("costAttributionId", "Cost-attribution source ID"),
  column("recognitionEvidenceId", "Recognition-evidence source ID"),
  column("treatment", "Reviewed treatment"),
  column("reviewedBy", "Finance reviewer"),
  column("reviewedAt", "Finance review recorded at", CellKind.Datetime),
  column("rationale", "Finance review rationale"),
  column("artifactIds", "Review evidence artifact source IDs"),
];

export const artifactColumns = [
  column("id", "Artifact source ID"),
  column("key", "Source record key (ISS, DOC, PLAN, PRD, Jira or other)"),
  column("kind", "Artifact kind"),
  column("sourceSystem", "Source system"),
  column("title", "Artifact title"),
  column("version", "Artifact version"),
  column("createdAt", "Created at (source precision)", CellKind.Datetime),
  column("updatedAt", "Updated at (source precision)", CellKind.Datetime),
  column(
    "firstObservedAt",
    "First observed in source cache UTC",
    CellKind.Datetime
  ),
  column(
    "observedAt",
    "Most recently observed in source cache UTC",
    CellKind.Datetime
  ),
  column("sourceTitleAvailable", "Upstream title was available"),
  column("url", "Source URL"),
  column("content", "Artifact content or retained evidence"),
];

export const linkColumns = [
  column("turnId", "Turn source ID"),
  column("usageRecordId", "Usage record source ID"),
  column("sessionId", "Session source ID"),
  column(
    "usageTimestamp",
    "Linked turn usage timestamp UTC",
    CellKind.Datetime
  ),
  column("scope", "Relationship scope (not a cost allocation)"),
  column("ownerId", "Relationship owner source ID"),
  column("artifactId", "Artifact source ID"),
  column("artifactKey", "Source artifact key"),
  column("artifactKind", "Artifact kind"),
  column("artifactUrl", "Source artifact URL"),
  column(
    "artifactCreatedAt",
    "Artifact created at (source precision)",
    CellKind.Datetime
  ),
  column(
    "artifactUpdatedAt",
    "Artifact updated at (source precision)",
    CellKind.Datetime
  ),
];
