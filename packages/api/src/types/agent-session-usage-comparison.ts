export const AgentSessionComparisonMetric = {
  Sessions: "sessions",
  Tokens: "tokens",
  MeteredCost: "meteredCost",
  ApiCost: "apiCost",
  TotalCost: "totalCost",
  PrsShipped: "prsShipped",
} as const;
export type AgentSessionComparisonMetric =
  (typeof AgentSessionComparisonMetric)[keyof typeof AgentSessionComparisonMetric];

export type AgentSessionUsageComparisonDeltas = Partial<
  Record<AgentSessionComparisonMetric, number>
>;

export type AgentSessionUsageComparison = {
  priorStartDate: string;
  priorEndDate: string;
  deltas: AgentSessionUsageComparisonDeltas;
};

export const AgentSessionComparisonMode = {
  Prior: "prior",
} as const;
export type AgentSessionComparisonMode =
  (typeof AgentSessionComparisonMode)[keyof typeof AgentSessionComparisonMode];

export const AGENT_SESSION_COMPARISON_MODES = [
  AgentSessionComparisonMode.Prior,
] as const;
