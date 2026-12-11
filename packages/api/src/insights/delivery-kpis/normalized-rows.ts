export const NormalizedPrState = {
  Open: "open",
  Merged: "merged",
  Closed: "closed",
  Draft: "draft",
} as const;
export type NormalizedPrState =
  (typeof NormalizedPrState)[keyof typeof NormalizedPrState];

export const NormalizedBranchStatus = {
  Active: "active",
  Merged: "merged",
  Abandoned: "abandoned",
} as const;
export type NormalizedBranchStatus =
  (typeof NormalizedBranchStatus)[keyof typeof NormalizedBranchStatus];

export type NormalizedPr = {
  state: NormalizedPrState;
  createdAt: number;
  mergedAt: number | null;
  closedAt: number | null;
  additions: number | null;
  deletions: number | null;
  enriched: boolean;
  observedAt: number;
  repo?: string;
  author?: string;
  isSinglePr?: boolean;
};

export type NormalizedSession = {
  startedAt: number;
  costUsd: number | null;
  tokens: number | null;
};

export type NormalizedBranch = {
  status: NormalizedBranchStatus;
  additions: number | null;
  deletions: number | null;
  startedAt: number;
  settledAt: number | null;
  hasPr?: boolean;
  repo?: string;
};

export type NormalizedDeliveryRows = {
  prs: NormalizedPr[];
  sessions: NormalizedSession[];
  branches: NormalizedBranch[];
  window: DeliveryWindow;
};

export type DeliveryWindow = {
  start: number;
  end: number;
};
