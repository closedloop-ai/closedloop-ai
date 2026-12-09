import { formatCost } from "@repo/app/shared/lib/format-utils";

export const Treatment = {
  Capitalizable: "capitalizable",
  Expense: "expense",
  Review: "review",
} as const;
export type Treatment = (typeof Treatment)[keyof typeof Treatment];

export const ReportState = {
  Ready: "ready",
  Loading: "loading",
  Unavailable: "unavailable",
  Empty: "empty",
} as const;
export type ReportState = (typeof ReportState)[keyof typeof ReportState];

export type ReportArtifact = {
  id: string;
  kind: string;
  title: string;
  content: string | null;
  version: string | null;
  updatedAt: string | null;
  key?: string;
  url?: string;
  sourceSystem?: string;
  createdAt?: string;
  observedAt?: string;
  firstObservedAt?: string;
  sourceTitleAvailable?: boolean;
};
export type ReportProject = {
  id: string;
  name: string;
  team: string | null;
  costCenter: string | null;
  assetCode: string | null;
  authorizedAt: string | null;
  requirementsAt: string | null;
  uncertaintyResolvedAt: string | null;
  readyAt: string | null;
  authorizationArtifactId: string | null;
  artifactIds: string[];
};
export type ReportActivity = {
  id: string;
  projectId: string | null;
  sessionId: string;
  epicId: string | null;
  ticketId: string | null;
  milestoneId: string | null;
  turnId: string;
  usageTimestamp: string;
  date: string;
  actor: string;
  model: string;
  provider: string;
  phase: string;
  activityCode: string | null;
  description: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costCents: number | null;
  usageEventCount?: number;
  lastUsageTimestamp?: string;
  treatment: Treatment;
  rationale: string;
  evidence: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  artifactIds: string[];
  billingId: string | null;
  arrangement: string | null;
  sourceEventId?: string;
  sourceTurnId?: string;
  sourceTurnTimestamp?: string;
  sourceTurnKind?: string;
  sourceTurnTimestampMeaning?: string;
  sourceSessionStartedAt?: string;
  sourceUserId?: string;
  repoFullName?: string;
  phaseSource?: string;
  phaseConfidence?: number;
  costSource?: string;
  sourceCostUsdEstimated?: number;
  cacheWriteTokens?: number;
  providerSource?: string;
  sourceWorkItemRef?: string;
  relatedArtifactIds?: string[];
  artifactLinkScope?: string;
};
export type AccountMapping = {
  id: string;
  activityCode: string;
  activityLabel: string;
  treatment: Treatment;
  accountCode: string;
  accountName: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  version: string;
};
export type ReportData = {
  sessionArtifactLinks?: {
    id: string;
    sessionId: string;
    artifactId: string;
    status: string;
    method: string;
    relation: string;
    observedAt: string;
  }[];
  provenance?: ReportProvenance;
  costBasis?: ReportCostBasis;
  usageGrain?: ReportUsageGrain;
  dataLabel?: string;
  asOf: string;
  periodEnd: string;
  windowEndAt: string;
  policyBasis: string;
  policyVersion: string;
  policyEffectiveFrom: string;
  policyNote: string;
  activityClassifications: ActivityClassification[];
  costAttributions: CostAttribution[];
  recognitionEvidence: RecognitionEvidence[];
  financeReviews: FinanceReview[];
  milestones: {
    id: string;
    projectId: string;
    name: string;
    dueAt: string;
    completedAt: string | null;
    artifactIds: string[];
  }[];
  epics: {
    id: string;
    projectId: string;
    name: string;
    artifactIds: string[];
  }[];
  tickets: {
    id: string;
    projectId: string;
    epicId: string | null;
    name: string;
    artifactId: string;
  }[];
  projects: ReportProject[];
  activities: ReportActivity[];
  artifacts: ReportArtifact[];
  mappings: AccountMapping[];
  sharedFees: {
    id: string;
    date: string;
    usageTimestamp: string;
    team: string;
    description: string;
    costCents: number;
    accountCode: string;
    billingId: string;
  }[];
  prepaids: {
    id: string;
    openingCents: number;
    additionsCents: number;
    consumedCents: number;
    closingCents: number;
    description: string;
    period: string;
  }[];
};
export type ReportFilters = {
  range: string;
  groupBy?: ReportGrouping;
  milestoneId?: string;
  epicId?: string;
  ticketId?: string;
  startAt?: string;
  endAt?: string;
  team: string;
  projectId: string;
  phase: string;
  treatment: string;
};
export type ReportTotals = {
  costCents: number;
  tokens: number;
  capitalizable: number;
  expense: number;
  review: number;
  pricedRows: number;
  unpricedRows: number;
};

export function filterActivities(
  data: ReportData,
  filters: ReportFilters
): ReportActivity[] {
  const window = resolveReportWindow(data, filters);
  if (!window.valid) {
    return [];
  }
  return data.activities.filter((activity) => {
    const time = Date.parse(activity.usageTimestamp);
    return (
      time >= window.start &&
      time < window.end &&
      matchesGroupFilter(data, activity, ReportGrouping.Team, filters.team) &&
      matchesGroupFilter(
        data,
        activity,
        ReportGrouping.Project,
        filters.projectId
      ) &&
      matchesGroupFilter(data, activity, ReportGrouping.Epic, filters.epicId) &&
      matchesGroupFilter(
        data,
        activity,
        ReportGrouping.Ticket,
        filters.ticketId
      ) &&
      matchesGroupFilter(
        data,
        activity,
        ReportGrouping.Milestone,
        filters.milestoneId
      ) &&
      (filters.phase === "all" || activity.phase === filters.phase) &&
      (filters.treatment === "all" || activity.treatment === filters.treatment)
    );
  });
}

export function totalActivities(activities: ReportActivity[]): ReportTotals {
  return activities.reduce(
    (total, row) => ({
      costCents: total.costCents + knownCostCents(row),
      tokens:
        total.tokens +
        row.inputTokens +
        row.outputTokens +
        row.cachedTokens +
        (row.cacheWriteTokens ?? 0),
      capitalizable:
        total.capitalizable +
        (row.treatment === Treatment.Capitalizable ? knownCostCents(row) : 0),
      expense:
        total.expense +
        (row.treatment === Treatment.Expense ? knownCostCents(row) : 0),
      review:
        total.review +
        (row.treatment === Treatment.Review ? knownCostCents(row) : 0),
      pricedRows: total.pricedRows + (row.costCents === null ? 0 : 1),
      unpricedRows: total.unpricedRows + (row.costCents === null ? 1 : 0),
    }),
    emptyTotals()
  );
}

export function resolveAccount(
  data: ReportData,
  activity: ReportActivity
): AccountMapping | undefined {
  return data.mappings.find(
    (mapping) =>
      mapping.activityCode === activity.activityCode &&
      mapping.treatment === activity.treatment &&
      mapping.effectiveFrom <= activity.usageTimestamp.slice(0, 10) &&
      (!mapping.effectiveTo ||
        activity.usageTimestamp.slice(0, 10) <= mapping.effectiveTo)
  );
}

export function resolveReportWindow(data: ReportData, filters: ReportFilters) {
  const end =
    filters.range === "custom"
      ? parseUtcInput(filters.endAt)
      : Date.parse(data.windowEndAt);
  const start =
    filters.range === "custom"
      ? parseUtcInput(filters.startAt)
      : end - Number(filters.range) * 86_400_000;
  return {
    start,
    end,
    valid: Number.isFinite(start) && Number.isFinite(end) && start < end,
  };
}

function parseUtcInput(value: string | undefined): number {
  if (!value) {
    return Number.NaN;
  }
  return Date.parse(value.endsWith("Z") ? value : `${value}Z`);
}

export const ReportGrouping = {
  Team: "team",
  Project: "project",
  Epic: "epic",
  Ticket: "ticket",
  Milestone: "milestone",
} as const;
export type ReportGrouping =
  (typeof ReportGrouping)[keyof typeof ReportGrouping];

export type ActivityClassification = {
  id: string;
  turnId: string;
  phase: string;
  activityCode: string;
  classifiedBy: string | null;
  classifiedAt: string | null;
  artifactIds: string[];
};

export type CostAttribution = {
  id: string;
  turnId: string;
  projectId: string;
  method: string;
  arrangement: string;
  billingId: string;
  incurredAt: string | null;
  costCents: number;
  attributedBy: string | null;
  attributedAt: string | null;
  artifactIds: string[];
};

export type RecognitionEvidence = {
  id: string;
  projectId: string;
  component: string;
  intendedFunction: string;
  scopeBasis: string;
  policyBasis: string;
  policyEffectiveFrom: string;
  preliminaryCompletedAt: string | null;
  managementAuthorizedAt: string | null;
  fundingCommittedAt: string | null;
  probableCompletionAssessedAt: string | null;
  probableCompletion: boolean | null;
  performanceRequirementsAt: string | null;
  applicationDevelopmentStartedAt: string | null;
  capitalizationStartAt: string | null;
  substantialTestingCompletedAt: string | null;
  readyForUseAt: string | null;
  capitalizationEndAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  artifactIds: string[];
};

export type FinanceReview = {
  id: string;
  turnId: string;
  classificationId: string;
  costAttributionId: string;
  recognitionEvidenceId: string;
  treatment: Treatment;
  reviewedBy: string | null;
  reviewedAt: string | null;
  rationale: string;
  artifactIds: string[];
};

export const treatmentLabels: Record<Treatment, string> = {
  [Treatment.Capitalizable]: "Capitalizable",
  [Treatment.Expense]: "Expense",
  [Treatment.Review]: "Needs review",
};

export const ReportCostBasis = { Estimated: "estimated" } as const;
export type ReportCostBasis =
  (typeof ReportCostBasis)[keyof typeof ReportCostBasis];
export const ReportUsageGrain = {
  RecordedUsageEvent: "recorded-token-event",
  RecordedAgentRoundtrip: "recorded-agent-roundtrip",
} as const;
export type ReportUsageGrain =
  (typeof ReportUsageGrain)[keyof typeof ReportUsageGrain];
export type ReportProvenance = {
  capturedAt: string;
  source: string;
  scope: string;
  queryWindowStart: string;
  queryWindowEnd: string;
  sourceEventCount: number;
  capturedEventCount: number;
  capturedSessionCount: number;
  notes: string[];
  unavailableFields: string[];
};

export function knownCostCents(row: ReportActivity): number {
  return row.costCents ?? 0;
}

export function countUsageEvents(rows: readonly ReportActivity[]): number {
  return rows.reduce((sum, row) => sum + (row.usageEventCount ?? 1), 0);
}

export function formatActivityCost(costCents: number | null): string {
  return costCents === null ? "Not recorded" : formatCost(costCents / 100);
}

export function describeProject(project: ReportProject): string {
  return [
    project.assetCode ?? "Not connected",
    project.costCenter ?? "Not connected",
    project.team,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function emptyTotals(): ReportTotals {
  return {
    costCents: 0,
    tokens: 0,
    capitalizable: 0,
    expense: 0,
    review: 0,
    pricedRows: 0,
    unpricedRows: 0,
  };
}

export function isCostUnknown(totals: ReportTotals): boolean {
  return totals.pricedRows === 0 && totals.unpricedRows > 0;
}

export function formatTotalCost(totals: ReportTotals): string {
  return formatActivityCost(isCostUnknown(totals) ? null : totals.costCents);
}

export const UNASSIGNED_GROUP_ID = "unassigned";

export function reportGroupKey(
  data: ReportData,
  activity: ReportActivity,
  grouping: ReportGrouping
): string {
  switch (grouping) {
    case ReportGrouping.Team:
      return (
        data.projects.find((project) => project.id === activity.projectId)
          ?.team ?? UNASSIGNED_GROUP_ID
      );
    case ReportGrouping.Project:
      return activity.projectId ?? UNASSIGNED_GROUP_ID;
    case ReportGrouping.Epic:
      return activity.epicId ?? UNASSIGNED_GROUP_ID;
    case ReportGrouping.Ticket:
      return activity.ticketId ?? UNASSIGNED_GROUP_ID;
    case ReportGrouping.Milestone:
      return activity.milestoneId ?? UNASSIGNED_GROUP_ID;
    default: {
      const exhaustiveGrouping: never = grouping;
      return exhaustiveGrouping;
    }
  }
}

function matchesGroupFilter(
  data: ReportData,
  activity: ReportActivity,
  grouping: ReportGrouping,
  selected: string | undefined
): boolean {
  return (
    !selected ||
    selected === "all" ||
    reportGroupKey(data, activity, grouping) === selected
  );
}
