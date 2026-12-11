import type {
  NormalizedBranch,
  NormalizedDeliveryRows,
  NormalizedPr,
  NormalizedSession,
} from "./normalized-rows.ts";
import { NormalizedPrState } from "./normalized-rows.ts";

function inWindow(ts: number, rows: NormalizedDeliveryRows): boolean {
  return ts >= rows.window.start && ts <= rows.window.end;
}

function mergedPrs(rows: NormalizedDeliveryRows): NormalizedPr[] {
  return rows.prs.filter(
    (pr) =>
      pr.state === NormalizedPrState.Merged &&
      pr.mergedAt !== null &&
      inWindow(pr.mergedAt, rows)
  );
}

function closedPrs(rows: NormalizedDeliveryRows): NormalizedPr[] {
  return rows.prs.filter(
    (pr) =>
      pr.state === NormalizedPrState.Closed &&
      pr.closedAt !== null &&
      inWindow(pr.closedAt, rows)
  );
}

function capturedPrs(rows: NormalizedDeliveryRows): NormalizedPr[] {
  return rows.prs.filter((pr) => inWindow(pr.createdAt, rows));
}

function decidedPrs(
  rows: NormalizedDeliveryRows,
  resolve: PrPopulationResolver = (key) => prPopulations[key](rows)
): NormalizedPr[] {
  return [...resolve("mergedPrs"), ...resolve("closedPrs")];
}

function activePrs(rows: NormalizedDeliveryRows): NormalizedPr[] {
  return rows.prs.filter(
    (pr) =>
      (pr.state === NormalizedPrState.Open ||
        pr.state === NormalizedPrState.Draft) &&
      inWindow(pr.observedAt, rows)
  );
}

function reviewBacklogPrs(rows: NormalizedDeliveryRows): NormalizedPr[] {
  return rows.prs.filter(
    (pr) => pr.state === NormalizedPrState.Open && inWindow(pr.observedAt, rows)
  );
}

function sessionBranches(rows: NormalizedDeliveryRows): NormalizedBranch[] {
  return rows.branches.filter(
    (branch) => inWindow(branch.startedAt, rows) && branch.hasPr === true
  );
}

function sessions(rows: NormalizedDeliveryRows): NormalizedSession[] {
  return rows.sessions.filter((session) => inWindow(session.startedAt, rows));
}

export const prPopulations = {
  mergedPrs,
  closedPrs,
  capturedPrs,
  decidedPrs,
  activePrs,
  reviewBacklogPrs,
} as const;
export type PrPopulationKey = keyof typeof prPopulations;

export type PrPopulationResolver = (key: PrPopulationKey) => NormalizedPr[];

export type PrPopulation = (
  rows: NormalizedDeliveryRows,
  resolve?: PrPopulationResolver
) => NormalizedPr[];

export const branchPopulations = {
  sessionBranches,
} as const;
export type BranchPopulationKey = keyof typeof branchPopulations;

export const sessionPopulations = {
  sessions,
} as const;
export type SessionPopulationKey = keyof typeof sessionPopulations;

export { inWindow };
