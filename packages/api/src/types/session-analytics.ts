export const LossClass = {
  Actionable: "actionable",
  Systemic: "systemic",
  Unattributed: "unattributed",
} as const;
export type LossClass = (typeof LossClass)[keyof typeof LossClass];

export const LOSS_CLASS_LABELS: Record<LossClass, string> = {
  [LossClass.Actionable]: "Actionable",
  [LossClass.Systemic]: "Systemic",
  [LossClass.Unattributed]: "Unattributed",
};

export const LOSS_CLASS_ORDER: readonly LossClass[] = [
  LossClass.Actionable,
  LossClass.Systemic,
  LossClass.Unattributed,
];

export const BehavioralCause = {
  Abandoned: "abandoned",
  DeadEnded: "dead_ended",
} as const;
export type BehavioralCause =
  (typeof BehavioralCause)[keyof typeof BehavioralCause];

export const BEHAVIORAL_CAUSE_LABELS: Record<BehavioralCause, string> = {
  [BehavioralCause.Abandoned]: "Abandoned mid-run",
  [BehavioralCause.DeadEnded]: "Ended with error, no artifact",
};

export const LostWorkWidget = {
  Totals: "totals",
  Trend: "trend",
  People: "people",
  SystemicCauses: "systemicCauses",
  BehavioralCauses: "behavioralCauses",
  LostSessions: "lostSessions",
} as const;
export type LostWorkWidget =
  (typeof LostWorkWidget)[keyof typeof LostWorkWidget];

export const TokenOpsWidget = {
  Outcomes: "outcomes",
  Waste: "waste",
  Models: "models",
} as const;
export type TokenOpsWidget =
  (typeof TokenOpsWidget)[keyof typeof TokenOpsWidget];

export type LostWorkTotals = {
  sessionCount: number;
  totalMinutes: number;
  productiveMinutes: number;
  minutesByClass: Record<LossClass, number>;
  sessionsByClass: Record<LossClass, number>;
};

export type LostWorkTrendPoint = {
  date: string;
  values: Record<LossClass, number>;
};

export type LostWorkPersonRow = {
  userId: string;
  engineer: string;
  sessionCount: number;
  totalMinutes: number;
  actionableMinutes: number;
  actionableSessions: number;
  systemicMinutes: number;
  systemicSessions: number;
  unattributedMinutes: number;
  unattributedSessions: number;
  actionableRatePct: number;
  baselineDeltaPts: number | null;
  dominantCause: string | null;
  dominantCauseClass: LossClass;
};

export const FAILURE_THROTTLE_SOURCE_LABELS: Record<string, string> = {
  provider_rate_limit: "Provider rate limit",
  usage_limit: "Usage limit",
  api_error: "Provider API error",
};

export type LostWorkCauseRow = {
  key: string;
  label: string;
  minutes: number;
  sessions: number;
};

export type LostWorkSessionRow = {
  id: string;
  title: string;
  engineer: string;
  repo: string;
  date: string;
  minutes: number;
  lossClass: LossClass;
  cause: string;
};

export type LostWorkInsightsResponse = {
  totals: LostWorkTotals;
  trend: LostWorkTrendPoint[];
  people: LostWorkPersonRow[];
  systemicCauses: LostWorkCauseRow[];
  behavioralCauses: LostWorkCauseRow[];
  lostSessions: LostWorkSessionRow[];
  unavailableWidgets: LostWorkWidget[];
};

export const ModelVerdict = {
  Overpowered: "overpowered",
  RightSized: "right_sized",
  Underpowered: "underpowered",
  Ungraded: "ungraded",
} as const;
export type ModelVerdict = (typeof ModelVerdict)[keyof typeof ModelVerdict];

export const MODEL_VERDICT_LABELS: Record<ModelVerdict, string> = {
  [ModelVerdict.Overpowered]: "Over-powered for the work",
  [ModelVerdict.RightSized]: "Right-sized",
  [ModelVerdict.Underpowered]: "Under-powered, retry-heavy",
  [ModelVerdict.Ungraded]: "Not enough data",
};

export type SpendOutcomeRow = {
  outcome: string;
  usd: number;
  sessions: number;
};

export type RecoverableWasteEstimate = {
  errorOutcomeUsd: number;
  lowUsd: number;
  highUsd: number;
  sessions: number;
  excludedUnknownUsd: number;
  lowRate: number;
  highRate: number;
};

export type ModelRightSizingRow = {
  model: string;
  usd: number;
  errorOutcomeUsd: number;
  sessions: number;
  medianTokens: number;
  medianWorkTokens?: number;
  usdPerSession: number;
  verdict: ModelVerdict;
  confidencePct?: number;
};

export type TokenOpsWasteInsightsResponse = {
  totalSpendUsd: number;
  outcomes: SpendOutcomeRow[];
  waste: RecoverableWasteEstimate;
  models: ModelRightSizingRow[];
  minGradedSessions: number;
  unavailableWidgets: TokenOpsWidget[];
};

export const SessionAnalyticsSection = {
  LostWork: "lost_work",
  TokenOpsWaste: "tokenops_waste",
  TokenCapitalization: "token_capitalization",
} as const;
export type SessionAnalyticsSection =
  (typeof SessionAnalyticsSection)[keyof typeof SessionAnalyticsSection];
