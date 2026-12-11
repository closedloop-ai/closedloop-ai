"use client";

import type { ReactNode } from "react";
import type { GitHubConnectTarget } from "../../github/lib/github-connect-target";
import { GatedMetricIndicatorVariant } from "../../shared/components/gated-metric-indicator";
import {
  BranchesStallCtaKind,
  type BranchesStallCtaSignals,
  DEFAULT_BRANCHES_STALL_CTA_SIGNALS,
  resolveBranchesStallCta,
} from "../lib/branches-stall-cta";
import {
  ConnectGitHubIndicator,
  GitHubConnectScope,
} from "./connect-github-indicator";

export type BranchesStallCta = {
  signals?: BranchesStallCtaSignals;
  createAccountAction?: ReactNode;
  githubConnect?: GitHubConnectTarget;
  connectOutcome?: ReactNode;
};

export function BranchesStallCtaSlot({
  connectOutcome,
  createAccountAction,
  githubConnect,
  signals = DEFAULT_BRANCHES_STALL_CTA_SIGNALS,
}: BranchesStallCta) {
  const kind = resolveBranchesStallCta(signals);
  if (kind === BranchesStallCtaKind.CreateAccount) {
    return <>{createAccountAction}</>;
  }
  if (kind === BranchesStallCtaKind.ConnectGitHub) {
    return (
      <div className="flex min-w-0 flex-col items-stretch gap-2">
        <ConnectGitHubIndicator
          connect={githubConnect}
          scope={GitHubConnectScope.List}
          variant={GatedMetricIndicatorVariant.Centered}
        />
        {connectOutcome}
      </div>
    );
  }
  return null;
}
