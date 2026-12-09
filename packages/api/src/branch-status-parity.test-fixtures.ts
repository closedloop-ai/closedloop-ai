import { GitHubPRState } from "./types/github-status.ts";

export const BranchStatusEvidence = {
  None: "none",
  Unobserved: "unobserved",
  Observed: "observed",
} as const;
export type BranchStatusEvidence =
  (typeof BranchStatusEvidence)[keyof typeof BranchStatusEvidence];

export type BranchStatusParityCase = {
  readonly name: string;
  readonly evidence: BranchStatusEvidence;
  readonly prState: GitHubPRState | null;
  readonly isDraft: boolean;
  readonly expected: string;
};

export const BRANCH_STATUS_PARITY_CASES: readonly BranchStatusParityCase[] = [
  {
    name: "a branch with no PR at all is Draft (ISS-14584)",
    evidence: BranchStatusEvidence.None,
    prState: null,
    isDraft: false,
    expected: "draft",
  },
  {
    name: "an unobserved PR derives the same Draft a PR-less branch derives",
    evidence: BranchStatusEvidence.Unobserved,
    prState: GitHubPRState.Open,
    isDraft: false,
    expected: "draft",
  },
  {
    name: "an observed open non-draft PR is Open",
    evidence: BranchStatusEvidence.Observed,
    prState: GitHubPRState.Open,
    isDraft: false,
    expected: "open",
  },
  {
    name: "an observed open draft PR is Draft",
    evidence: BranchStatusEvidence.Observed,
    prState: GitHubPRState.Open,
    isDraft: true,
    expected: "draft",
  },
  {
    name: "an observed merged PR is Merged",
    evidence: BranchStatusEvidence.Observed,
    prState: GitHubPRState.Merged,
    isDraft: false,
    expected: "merged",
  },
  {
    name: "merge evidence beats a stale draft flag (FEA-4333)",
    evidence: BranchStatusEvidence.Observed,
    prState: GitHubPRState.Merged,
    isDraft: true,
    expected: "merged",
  },
  {
    name: "an observed closed non-draft PR is Closed",
    evidence: BranchStatusEvidence.Observed,
    prState: GitHubPRState.Closed,
    isDraft: false,
    expected: "closed",
  },
  {
    name: "a closed DRAFT PR is Draft on both surfaces, not Closed",
    evidence: BranchStatusEvidence.Observed,
    prState: GitHubPRState.Closed,
    isDraft: true,
    expected: "draft",
  },
];
