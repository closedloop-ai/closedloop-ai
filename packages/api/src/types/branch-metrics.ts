import type { BranchVisibleLifecyclePhase } from "./branch-phase-attribution.js";

export const BranchMetricId = {
  ActiveBranches: "active_branches",
  AiSpend: "ai_spend",
  LastActive: "last_active",
  LeadTime: "lead_time",
  AbandonmentTime: "abandonment_time",
  IdleTime: "idle_time",
  ListLocPerDollar: "list_loc_per_dollar",
  DetailLocPerDollar: "detail_loc_per_dollar",
  MedianPrSize: "median_pr_size",
  MergeRate: "merge_rate",
  CanonicalLocPerDollar: "canonical_loc_per_dollar",
  TotalLocPushed: "total_loc_pushed",
  PushedLocPerDollar: "pushed_loc_per_dollar",
} as const;
export type BranchMetricId =
  (typeof BranchMetricId)[keyof typeof BranchMetricId];

export const BranchMetricTerminalStatus = {
  Canceled: "canceled",
} as const;
export type BranchMetricTerminalStatus =
  (typeof BranchMetricTerminalStatus)[keyof typeof BranchMetricTerminalStatus];

export const BranchMetricAvailability = {
  Complete: "complete",
  Partial: "partial",
  Unavailable: "unavailable",
  NotApplicable: "not_applicable",
  NoData: "no_data",
} as const;
export type BranchMetricAvailability =
  (typeof BranchMetricAvailability)[keyof typeof BranchMetricAvailability];

export const BranchMetricDisclosure = {
  BranchesIncomplete:
    "* Calculated from part of the current selection. Some branches in this filter are not included in this figure.",
  BranchesAndEvidenceIncomplete:
    "* Calculated from part of the current selection. Some branches in this filter are not included, and some qualifying values for those that are remain unavailable.",
  CostIncomplete:
    "* Calculated from available qualifying Session costs. Activity with unavailable cost is excluded.",
  DefaultIncomplete:
    "* Calculated from available data. Some qualifying values are unavailable, so this number is incomplete.",
  LocIncomplete:
    "* Result uses verified publication LOC and all known qualifying Session cost; unavailable evidence is excluded.",
  PenseroAcquisitionDaysFailed:
    "* Calculated from the Pensero delivery days collected so far. Some days could not be collected, and earlier history is still being collected.",
  PenseroAcquisitionIncomplete:
    "* Calculated from the Pensero delivery days collected so far. Earlier history is still being collected.",
  PenseroAttributionAmbiguous:
    "* Calculated from the Pensero delivery days collected so far. Some points belong to more than one branch, and earlier history is still being collected.",
  PenseroDaysFailedAndAttributionAmbiguous:
    "* Calculated from the Pensero delivery days collected so far. Some days could not be collected, some points belong to more than one branch, and earlier history is still being collected.",
  PenseroPointValuesUnreadable:
    "* Calculated from the Pensero delivery days collected so far. Some point values could not be read, and earlier history is still being collected.",
  PenseroDaysFailedAndPointValuesUnreadable:
    "* Calculated from the Pensero delivery days collected so far. Some days could not be collected, some point values could not be read, and earlier history is still being collected.",
  PenseroAttributionAmbiguousAndPointValuesUnreadable:
    "* Calculated from the Pensero delivery days collected so far. Some points belong to more than one branch, some point values could not be read, and earlier history is still being collected.",
  PenseroDaysFailedAttributionAmbiguousAndPointValuesUnreadable:
    "* Calculated from the Pensero delivery days collected so far. Some days could not be collected, some points belong to more than one branch, some point values could not be read, and earlier history is still being collected.",
  PrCoverageIncomplete:
    "* Calculated from the PRs linked to these branches. Some qualifying pull requests are unavailable.",
  PrIncomplete:
    "* Calculated from merged PRs with known line counts. Some qualifying pull request sizes are unavailable.",
  PushedLocIncomplete:
    "* Counted from recorded pushes. Published changes with no recorded push are excluded, so this total is incomplete.",
} as const;
export type BranchMetricDisclosure =
  (typeof BranchMetricDisclosure)[keyof typeof BranchMetricDisclosure];

export const BranchMetricPeriod = {
  SevenDays: "7d",
  ThirtyDays: "30d",
  SixtyDays: "60d",
  NinetyDays: "90d",
  All: "all",
} as const;
export type BranchMetricPeriod =
  (typeof BranchMetricPeriod)[keyof typeof BranchMetricPeriod];

export const BranchMetricComparisonLabel = {
  WeekOverWeek: "WoW",
  MonthOverMonth: "MoM",
  PriorSixtyDays: "vs prior 60d",
  QuarterOverQuarter: "QoQ",
  AllTime: "all time",
} as const;
export type BranchMetricComparisonLabel =
  (typeof BranchMetricComparisonLabel)[keyof typeof BranchMetricComparisonLabel];

export const BranchMetricUnit = {
  Count: "count",
  Lines: "lines",
  LinesPerDollar: "loc_per_dollar",
  Milliseconds: "milliseconds",
  Percentage: "percentage",
  Timestamp: "timestamp",
  Usd: "usd",
} as const;
export type BranchMetricUnit =
  (typeof BranchMetricUnit)[keyof typeof BranchMetricUnit];

export const BranchMetricEventTime = {
  BoundarySnapshot: "boundary_snapshot",
  LastQualifyingActivity: "last_qualifying_activity",
  MergedAt: "merged_at",
  OutcomeTerminalAt: "outcome_terminal_at",
  PullRequestTerminalAt: "pull_request_terminal_at",
  PublicationAt: "publication_at",
  SessionCostAt: "session_cost_at",
  SelectedBranchLifetime: "selected_branch_lifetime",
} as const;
export type BranchMetricEventTime =
  (typeof BranchMetricEventTime)[keyof typeof BranchMetricEventTime];

export type BranchMetricDefinition = {
  id: BranchMetricId;
  label: string;
  unit: BranchMetricUnit;
  population: string;
  numerator: string;
  denominator: string | null;
  numeratorEventTime: BranchMetricEventTime;
  denominatorEventTime: BranchMetricEventTime | null;
  periodBehavior: string;
  applicability: string;
};

export const BRANCH_METRIC_DICTIONARY = {
  [BranchMetricId.ActiveBranches]: {
    id: BranchMetricId.ActiveBranches,
    label: "Active branches",
    unit: BranchMetricUnit.Count,
    population:
      "full eligible Branch cohort after common non-date filters before pagination",
    numerator: "branches active at the period boundary",
    denominator: null,
    numeratorEventTime: BranchMetricEventTime.BoundarySnapshot,
    denominatorEventTime: null,
    periodBehavior:
      "current boundary snapshot; prior requires historical status evidence",
    applicability: "eligible Branch records with a resolved canonical status",
  },
  [BranchMetricId.AiSpend]: {
    id: BranchMetricId.AiSpend,
    label: "AI spend",
    unit: BranchMetricUnit.Usd,
    population: "qualifying Session cost contributions",
    numerator: "deduplicated total estimated Session cost",
    denominator: null,
    numeratorEventTime: BranchMetricEventTime.SessionCostAt,
    denominatorEventTime: null,
    periodBehavior:
      "qualifying cost activity in the selected adjacent UTC window",
    applicability: "nonempty filtered Branch cohort",
  },
  [BranchMetricId.LastActive]: {
    id: BranchMetricId.LastActive,
    label: "Last active",
    unit: BranchMetricUnit.Timestamp,
    population: "qualifying persisted Session activity and attributable events",
    numerator: "maximum authoritative occurrence or completion time",
    denominator: null,
    numeratorEventTime: BranchMetricEventTime.LastQualifyingActivity,
    denominatorEventTime: null,
    periodBehavior:
      "maximum qualifying authoritative event time across the cohort",
    applicability:
      "nonempty filtered Branch cohort with attributable activity evidence",
  },
  [BranchMetricId.LeadTime]: {
    id: BranchMetricId.LeadTime,
    label: "Lead time for change",
    unit: BranchMetricUnit.Milliseconds,
    population: "latest selected merged PR cycle",
    numerator: "merge time minus qualifying successful push anchor",
    denominator: null,
    numeratorEventTime: BranchMetricEventTime.OutcomeTerminalAt,
    denominatorEventTime: null,
    periodBehavior: "selected Branch lifetime; latest selected PR cycle only",
    applicability: "selected merged PR cycle",
  },
  [BranchMetricId.AbandonmentTime]: {
    id: BranchMetricId.AbandonmentTime,
    label: "Abandonment Duration",
    unit: BranchMetricUnit.Milliseconds,
    population: "latest selected closed-unmerged PR cycle",
    numerator: "close time minus qualifying successful push anchor",
    denominator: null,
    numeratorEventTime: BranchMetricEventTime.OutcomeTerminalAt,
    denominatorEventTime: null,
    periodBehavior: "selected Branch lifetime; latest selected PR cycle only",
    applicability: "selected closed-unmerged PR cycle",
  },
  [BranchMetricId.IdleTime]: {
    id: BranchMetricId.IdleTime,
    label: "Idle/waiting",
    unit: BranchMetricUnit.Milliseconds,
    population: "latest selected terminal PR cycle",
    numerator:
      "outcome span minus union of clipped Build, Review, Rework intervals",
    denominator: null,
    numeratorEventTime: BranchMetricEventTime.OutcomeTerminalAt,
    denominatorEventTime: null,
    periodBehavior: "selected terminal outcome span",
    applicability: "selected terminal PR cycle with a trustworthy outcome span",
  },
  [BranchMetricId.ListLocPerDollar]: {
    id: BranchMetricId.ListLocPerDollar,
    label: "LOC per $",
    unit: BranchMetricUnit.LinesPerDollar,
    population:
      "verified publication LOC and qualifying Session cost in the filtered scope",
    numerator:
      "per branch, successful-push additions plus deletions deduplicated by push, or admitted merged-PR additions plus deletions deduplicated by change identity when captured pushes do not cover every admitted merged PR",
    denominator:
      "deduplicated total estimated Session cost using the global Branch divisor",
    numeratorEventTime: BranchMetricEventTime.PublicationAt,
    denominatorEventTime: BranchMetricEventTime.SessionCostAt,
    periodBehavior:
      "independently window publication LOC and Session cost activity, then divide their totals",
    applicability:
      "nonempty filtered Branch cohort with a qualifying Session population and defensible evidence totals",
  },
  [BranchMetricId.DetailLocPerDollar]: {
    id: BranchMetricId.DetailLocPerDollar,
    label: "LOC per $",
    unit: BranchMetricUnit.LinesPerDollar,
    population: "selected Branch lifetime",
    numerator:
      "per branch, lifetime successful-push additions plus deletions deduplicated by push, or admitted merged-PR additions plus deletions deduplicated by change identity when captured pushes do not cover every admitted merged PR",
    denominator: "selected Branch lifetime total estimated cost",
    numeratorEventTime: BranchMetricEventTime.SelectedBranchLifetime,
    denominatorEventTime: BranchMetricEventTime.SelectedBranchLifetime,
    periodBehavior: "selected Branch lifetime; list date filter does not apply",
    applicability:
      "qualifying Branch Session population with defensible lifetime publication LOC and positive Branch cost",
  },
  [BranchMetricId.MedianPrSize]: {
    id: BranchMetricId.MedianPrSize,
    label: "Median PR size",
    unit: BranchMetricUnit.Lines,
    population: "distinct merged PRs with known gross LOC",
    numerator: "median additions plus deletions",
    denominator: null,
    numeratorEventTime: BranchMetricEventTime.MergedAt,
    denominatorEventTime: null,
    periodBehavior: "distinct merged PRs assigned by mergedAt",
    applicability: "nonempty merged-PR population with defensible LOC",
  },
  [BranchMetricId.MergeRate]: {
    id: BranchMetricId.MergeRate,
    label: "Merge rate",
    unit: BranchMetricUnit.Percentage,
    population: "distinct decided PRs",
    numerator: "merged PR count",
    denominator: "merged plus closed-unmerged PR count",
    numeratorEventTime: BranchMetricEventTime.PullRequestTerminalAt,
    denominatorEventTime: BranchMetricEventTime.PullRequestTerminalAt,
    periodBehavior: "decided PRs assigned by mergedAt or closedAt",
    applicability: "at least one distinct decided associated PR",
  },
  [BranchMetricId.CanonicalLocPerDollar]: {
    id: BranchMetricId.CanonicalLocPerDollar,
    label: "LOC per $",
    unit: BranchMetricUnit.LinesPerDollar,
    population:
      "verified publication LOC in the filtered scope over the cohort's total estimated cost",
    numerator:
      "per branch, successful-push additions plus deletions deduplicated by push, or admitted merged-PR additions plus deletions deduplicated by change identity when captured pushes do not cover every admitted merged PR",
    denominator:
      "total estimated cost: each distinct Session's estimated cost counted once, every billing lane included",
    numeratorEventTime: BranchMetricEventTime.PublicationAt,
    denominatorEventTime: BranchMetricEventTime.SessionCostAt,
    periodBehavior:
      "publication LOC in the selected adjacent UTC window over the cohort's total estimated cost",
    applicability:
      "nonempty filtered Branch cohort with publication evidence and positive total estimated cost",
  },
  [BranchMetricId.TotalLocPushed]: {
    id: BranchMetricId.TotalLocPushed,
    label: "Total LOC pushed",
    unit: BranchMetricUnit.Lines,
    population:
      "verified successful-push publication evidence in the filtered scope",
    numerator: "deduplicated successful-push additions plus deletions",
    denominator: null,
    numeratorEventTime: BranchMetricEventTime.PublicationAt,
    denominatorEventTime: null,
    periodBehavior:
      "publication LOC assigned to the selected adjacent UTC window",
    applicability:
      "nonempty filtered Branch cohort with defensible successful-push evidence",
  },
  [BranchMetricId.PushedLocPerDollar]: {
    id: BranchMetricId.PushedLocPerDollar,
    label: "LOC per $",
    unit: BranchMetricUnit.LinesPerDollar,
    population:
      "successful-push publication LOC and the cohort's own qualifying cost in the filtered scope",
    numerator: "deduplicated successful-push additions plus deletions",
    denominator:
      "the estimated cost total the spend figure reports for the same cohort",
    numeratorEventTime: BranchMetricEventTime.PublicationAt,
    denominatorEventTime: BranchMetricEventTime.SessionCostAt,
    periodBehavior:
      "publication LOC and cost activity in the selected adjacent UTC window",
    applicability:
      "nonempty filtered Branch cohort with successful-push evidence and positive estimated cost",
  },
} as const satisfies Record<BranchMetricId, BranchMetricDefinition>;

export type BranchMetricCoverage = {
  included: number;
  total: number;
};

export type BranchMetricResult<Value> =
  | {
      state: typeof BranchMetricAvailability.Complete;
      value: Value;
      coverage?: BranchMetricCoverage;
    }
  | {
      state: typeof BranchMetricAvailability.Partial;
      value: Value;
      coverage?: BranchMetricCoverage;
      disclosure: BranchMetricDisclosure;
    }
  | {
      state:
        | typeof BranchMetricAvailability.Unavailable
        | typeof BranchMetricAvailability.NotApplicable
        | typeof BranchMetricAvailability.NoData;
      value: null;
    };

export type BranchMetricWindow = {
  startAt: string | null;
  endAt: string;
};

export type BranchMetricComparison = {
  label: Exclude<
    BranchMetricComparisonLabel,
    typeof BranchMetricComparisonLabel.AllTime
  >;
  priorWindow: BranchMetricWindow;
  deltaPct: BranchMetricResult<number>;
};

export type BranchMetricSeries = readonly (number | null)[];

export type BranchListMetricValue = {
  current: BranchMetricResult<number>;
  comparison?: BranchMetricComparison;
  series?: BranchMetricSeries;
};

export type BranchListWindowScopedMetrics = {
  activeBranches: BranchListMetricValue;
  aiSpendUsd: BranchListMetricValue;
};

export type BranchListMetricBundle = {
  period: BranchMetricPeriod;
  label: BranchMetricComparisonLabel;
  window: BranchMetricWindow;
  cohortSize: number;
  lastActiveAt: BranchMetricResult<string>;
  activeBranches: BranchListMetricValue;
  locPerDollar: BranchListMetricValue;
  medianPrSize: BranchListMetricValue;
  aiSpendUsd: BranchListMetricValue;
  mergeRatePct: BranchListMetricValue;
  canonicalLocPerDollar?: BranchListMetricValue;
  totalLocPushed?: BranchListMetricValue;
  pushedLocPerDollar?: BranchListMetricValue;
  penseroPointsPerDollar?: BranchListMetricValue;
  windowScoped?: BranchListWindowScopedMetrics;
};

export type BranchDetailMetricBundle = {
  locPerDollar: BranchMetricResult<number>;
  penseroPointsPerDollar?: BranchMetricResult<number>;
  phaseCostUsd: Record<BranchVisibleLifecyclePhase, BranchMetricResult<number>>;
  totalCostUsd: BranchMetricResult<number>;
  leadTimeMs: BranchMetricResult<number>;
  abandonmentTimeMs: BranchMetricResult<number>;
  idleTimeMs: BranchMetricResult<number>;
};

export const BranchMetricPullRequestOutcome = {
  Merged: "merged",
  ClosedUnmerged: "closed_unmerged",
  Open: "open",
  Draft: "draft",
} as const;
export type BranchMetricPullRequestOutcome =
  (typeof BranchMetricPullRequestOutcome)[keyof typeof BranchMetricPullRequestOutcome];

export type BranchMetricSelectedCycle = {
  cycleId: string;
  openedAt: string | null;
  terminalAt: string | null;
  outcome: BranchMetricPullRequestOutcome;
  successfulPushes: readonly {
    cycleId: string;
    occurredAt: string | null;
  }[];
};
