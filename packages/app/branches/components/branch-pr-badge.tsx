"use client";

import type { BranchPrState } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import { Chip } from "@repo/design-system/components/ui/chip";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import { toneTextClass } from "@repo/design-system/components/ui/tone-label";
import { cn } from "@repo/design-system/lib/utils";
import { GitPullRequestIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  BRANCH_PULL_REQUEST_UNCONFIRMED_EXPLANATION,
  BRANCH_PULL_REQUEST_UNCONFIRMED_LABEL,
} from "../lib/branch-outcome-copy";
import { isGithubPrUrl } from "../lib/branch-pr-url";

export type BranchPRBadgeProps = {
  prNumber: number | null;
  prTitle?: string | null;
  prState?: BranchPrState | null;
  prUrl?: string | null;
  repoShortName?: string | null;
};

const PR_STATE_VARIANT: Record<
  GitHubPRState,
  "info" | "success" | "destructive"
> = {
  [GitHubPRState.Open]: "info",
  [GitHubPRState.Merged]: "success",
  [GitHubPRState.Closed]: "destructive",
};

export function BranchPRBadge({
  prNumber,
  prTitle,
  prState,
  prUrl,
  repoShortName,
}: BranchPRBadgeProps): ReactNode {
  if (prNumber == null) {
    return <GridEmptyValue />;
  }

  const unconfirmed = prState == null;
  const variant = prState ? PR_STATE_VARIANT[prState] : "muted";
  const chipClassName = cn(CHIP_CLASS, PR_LIGHT_CONTRAST[variant]);
  const label = repoShortName ? `${repoShortName}#${prNumber}` : `#${prNumber}`;
  const title = prTitle ?? label;
  const accessibleLabel = unconfirmed
    ? `${label} ${BRANCH_PULL_REQUEST_UNCONFIRMED_LABEL}, ${BRANCH_PULL_REQUEST_UNCONFIRMED_EXPLANATION}`
    : label;
  const content = (
    <>
      <GitPullRequestIcon className="size-3 shrink-0" />
      <span className="flex min-w-0 items-center">
        {repoShortName ? (
          <span className="truncate">{repoShortName}</span>
        ) : null}
        <span className="shrink-0">#{prNumber}</span>
      </span>
      {unconfirmed ? (
        <>
          <span className="min-w-0 truncate">
            {BRANCH_PULL_REQUEST_UNCONFIRMED_LABEL}
          </span>

          <span className="sr-only">{`, ${BRANCH_PULL_REQUEST_UNCONFIRMED_EXPLANATION}`}</span>
        </>
      ) : null}
    </>
  );

  if (isGithubPrUrl(prUrl)) {
    return (
      <Chip
        asChild
        className={chipClassName}
        interactive
        title={title}
        variant={variant}
      >
        <a
          aria-label={accessibleLabel}
          href={prUrl}
          rel="noreferrer"
          target="_blank"
        >
          {content}
        </a>
      </Chip>
    );
  }

  return (
    <Chip className={chipClassName} title={title} variant={variant}>
      {content}
    </Chip>
  );
}

const CHIP_CLASS = "relative min-w-0 gap-1";

const PR_LIGHT_CONTRAST: Partial<
  Record<(typeof PR_STATE_VARIANT)[GitHubPRState] | "muted", string>
> = {
  info: `${toneTextClass("info")} dark:text-info`,
  success: `${toneTextClass("success")} dark:text-success`,
};
