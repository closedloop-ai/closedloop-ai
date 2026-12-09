"use client";

import type { BranchPrState } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import { BranchChangesBar } from "@repo/app/branches/components/branch-changes-bar";
import {
  type BranchChecksRollup,
  BranchChecksStatusValue,
} from "@repo/app/branches/components/branch-checks-status-value";
import { BranchPRBadge } from "@repo/app/branches/components/branch-pr-badge";
import { BRANCH_PULL_REQUEST_UNCONFIRMED_LABEL } from "@repo/app/branches/lib/branch-outcome-copy";
import { Chip } from "@repo/design-system/components/ui/chip";
import { Link } from "@repo/navigation/link";
import { GitBranchIcon } from "lucide-react";
import type { ReactNode } from "react";

export const LinkedWorkBranchState = {
  InProgress: "in-progress",
  InReview: "in-review",
  Merged: "merged",
  ClosedWithoutMerge: "closed-without-merge",
  Unconfirmed: "unconfirmed",
} as const;
export type LinkedWorkBranchState =
  (typeof LinkedWorkBranchState)[keyof typeof LinkedWorkBranchState];

export const LINKED_WORK_BRANCH_STATE_LABELS: Readonly<
  Record<LinkedWorkBranchState, string>
> = {
  [LinkedWorkBranchState.InProgress]: "In progress",
  [LinkedWorkBranchState.InReview]: "In review",
  [LinkedWorkBranchState.Merged]: "Merged",
  [LinkedWorkBranchState.ClosedWithoutMerge]: "Closed without merge",
  [LinkedWorkBranchState.Unconfirmed]: BRANCH_PULL_REQUEST_UNCONFIRMED_LABEL,
};

const BRANCH_STATE_VARIANT: Readonly<
  Record<LinkedWorkBranchState, "muted" | "info" | "success" | "destructive">
> = {
  [LinkedWorkBranchState.InProgress]: "muted",
  [LinkedWorkBranchState.InReview]: "info",
  [LinkedWorkBranchState.Merged]: "success",
  [LinkedWorkBranchState.ClosedWithoutMerge]: "destructive",
  [LinkedWorkBranchState.Unconfirmed]: "muted",
};

export function LinkedWorkBranchStateChip({
  state,
}: Readonly<{ state: LinkedWorkBranchState }>) {
  return (
    <Chip size="sm" variant={BRANCH_STATE_VARIANT[state]}>
      {LINKED_WORK_BRANCH_STATE_LABELS[state]}
    </Chip>
  );
}

export function linkedWorkBranchState(
  pullRequest: { state: BranchPrState | null } | null
): LinkedWorkBranchState {
  if (pullRequest === null) {
    return LinkedWorkBranchState.InProgress;
  }
  switch (pullRequest.state) {
    case GitHubPRState.Open:
      return LinkedWorkBranchState.InReview;
    case GitHubPRState.Merged:
      return LinkedWorkBranchState.Merged;
    case GitHubPRState.Closed:
      return LinkedWorkBranchState.ClosedWithoutMerge;
    default:
      return LinkedWorkBranchState.Unconfirmed;
  }
}

export const LINKED_WORK_FIELD_SOURCES = {
  name: "BranchRow.branchName; opens the Branch screen",
  state: "BranchRow.prState + mergedAt (GitHub pull_request webhook)",
  subIssue: "Artifact link: the branch implements a sub-issue",
  pullRequest: "BranchRow.prNumber, prTitle, prUrl",
  checks:
    "BranchRow.checksStatus, checksPassed, checksTotal (GitHub check_run webhook)",
  changes:
    "BranchRow.additions, deletions (branch file cache, else the PR's diff stats; FEA-4268)",
} as const;

export type LinkedWorkBranch = BranchChecksRollup & {
  key: string;
  name: string;
  href: string | null;
  repoShortName: string | null;
  subIssue?: { slug: string; href: string | null } | null;
  pullRequest: {
    number: number;
    title: string | null;
    state: BranchPrState | null;
    url: string | null;
  } | null;
  additions: number | null;
  deletions: number | null;
};

export function LinkedWorkCard({
  branches,
  showSources = false,
}: Readonly<{
  branches: readonly LinkedWorkBranch[];
  showSources?: boolean;
}>) {
  return (
    <div className="flex flex-col gap-3">
      {branches.length === 0 ? (
        <p className="flex items-center gap-2 rounded-lg border border-dashed p-4 text-muted-foreground text-sm">
          <GitBranchIcon aria-hidden="true" className="size-4" />
          No branch yet
        </p>
      ) : (
        <ul aria-label="Branches" className="flex flex-col gap-3">
          {branches.map((branch) => (
            <li key={branch.key}>
              <LinkedWorkBranchRow branch={branch} showSources={showSources} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function LinkedWorkBranchRow({
  branch,
  showSources,
}: Readonly<{ branch: LinkedWorkBranch; showSources: boolean }>) {
  const state = linkedWorkBranchState(branch.pullRequest);
  return (
    <article
      aria-label={branch.name}
      className="flex flex-col gap-2 rounded-lg border bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <GitBranchIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <Sourced show={showSources} source={LINKED_WORK_FIELD_SOURCES.name}>
          {branch.href ? (
            <Link
              className="min-w-0 truncate font-mono hover:underline"
              href={branch.href}
            >
              {branch.name}
            </Link>
          ) : (
            <span className="min-w-0 truncate font-mono">{branch.name}</span>
          )}
        </Sourced>
        <Sourced show={showSources} source={LINKED_WORK_FIELD_SOURCES.state}>
          <LinkedWorkBranchStateChip state={state} />
        </Sourced>
        {branch.subIssue ? (
          <Sourced
            show={showSources}
            source={LINKED_WORK_FIELD_SOURCES.subIssue}
          >
            <span className="text-muted-foreground text-xs">
              on{" "}
              {branch.subIssue.href ? (
                <Link
                  className="font-mono hover:underline"
                  href={branch.subIssue.href}
                >
                  {branch.subIssue.slug}
                </Link>
              ) : (
                <span className="font-mono">{branch.subIssue.slug}</span>
              )}
            </span>
          </Sourced>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {branch.pullRequest ? (
          <Sourced
            show={showSources}
            source={LINKED_WORK_FIELD_SOURCES.pullRequest}
          >
            <BranchPRBadge
              prNumber={branch.pullRequest.number}
              prState={branch.pullRequest.state}
              prTitle={branch.pullRequest.title}
              prUrl={branch.pullRequest.url}
              repoShortName={branch.repoShortName}
            />
          </Sourced>
        ) : null}
        <Sourced show={showSources} source={LINKED_WORK_FIELD_SOURCES.checks}>
          <BranchChecksStatusValue
            checksPassed={branch.checksPassed}
            checksStatus={branch.checksStatus}
            checksTotal={branch.checksTotal}
          />
        </Sourced>
        <Sourced show={showSources} source={LINKED_WORK_FIELD_SOURCES.changes}>
          <span className="block w-28">
            <BranchChangesBar
              additions={branch.additions}
              deletions={branch.deletions}
            />
          </span>
        </Sourced>
      </div>
    </article>
  );
}

function Sourced({
  children,
  show,
  source,
}: Readonly<{ children: ReactNode; show: boolean; source: string }>) {
  if (!show) {
    return children;
  }
  return (
    <span className="inline-flex min-w-0 flex-col items-start gap-0.5">
      {children}
      <code className="font-mono text-[11px] text-muted-foreground">
        {source}
      </code>
    </span>
  );
}
