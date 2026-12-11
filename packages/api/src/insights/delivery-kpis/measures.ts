import type {
  NormalizedBranch,
  NormalizedPr,
  NormalizedSession,
} from "./normalized-rows.ts";

function linesGross(pr: NormalizedPr): number {
  return (pr.additions ?? 0) + (pr.deletions ?? 0);
}

function linesNet(pr: NormalizedPr): number {
  return (pr.additions ?? 0) - (pr.deletions ?? 0);
}

function branchLinesGross(branch: NormalizedBranch): number {
  return (branch.additions ?? 0) + (branch.deletions ?? 0);
}

function mergeLatencyMs(pr: NormalizedPr): number | null {
  if (pr.mergedAt === null || pr.mergedAt < pr.createdAt) {
    return null;
  }
  return pr.mergedAt - pr.createdAt;
}

function cost(session: NormalizedSession): number | null {
  return session.costUsd;
}

function tokens(session: NormalizedSession): number | null {
  return session.tokens;
}

function one(): number {
  return 1;
}

export const prMeasures = {
  linesGross,
  linesNet,
  mergeLatencyMs,
  one,
} as const;
export type PrMeasureKey = keyof typeof prMeasures;

export const branchMeasures = {
  branchLinesGross,
  one,
} as const;
export type BranchMeasureKey = keyof typeof branchMeasures;

export const sessionMeasures = {
  cost,
  tokens,
  one,
} as const;
export type SessionMeasureKey = keyof typeof sessionMeasures;
