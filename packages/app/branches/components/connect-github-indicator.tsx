"use client";

import {
  GatedMetricIndicator,
  GatedMetricIndicatorVariant,
} from "@repo/app/shared/components/gated-metric-indicator";
import { PlugIcon } from "lucide-react";
import { GitHubConnectAction } from "../../github/lib/github-connect-action";
import { GITHUB_CONNECT_COPY } from "../../github/lib/github-connect-copy";
import type { GitHubConnectTarget } from "../../github/lib/github-connect-target";

export type ConnectGitHubIndicatorProps = {
  connect?: GitHubConnectTarget;
  variant?: GatedMetricIndicatorVariant;
  scope?: GitHubConnectScope;
  withSupportingCopy?: boolean;
  className?: string;
};

export const GitHubConnectScope = {
  Metric: "metric",
  List: "list",
} as const;
export type GitHubConnectScope =
  (typeof GitHubConnectScope)[keyof typeof GitHubConnectScope];

export function ConnectGitHubIndicator({
  connect,
  scope = GitHubConnectScope.Metric,
  variant = GatedMetricIndicatorVariant.Centered,
  withSupportingCopy = false,
  className,
}: ConnectGitHubIndicatorProps) {
  const copy =
    GITHUB_CONNECT_COPY[connect?.action ?? GitHubConnectAction.Connect];
  const isCard = variant === GatedMetricIndicatorVariant.Card;
  return (
    <GatedMetricIndicator
      actionHref={connect?.href}
      className={className}
      ctaLabel={isCard ? (copy.cardCtaLabel ?? copy.ctaLabel) : copy.ctaLabel}
      explanation={connectExplanation({ copy, scope, variant })}
      icon={PlugIcon}
      onAction={connect?.onConnect}
      supportingCopy={
        isCard && withSupportingCopy ? copy.cardSupportingCopy : undefined
      }
      variant={variant}
    />
  );
}

function connectExplanation({
  copy,
  scope,
  variant,
}: {
  copy: (typeof GITHUB_CONNECT_COPY)[GitHubConnectAction];
  scope: GitHubConnectScope;
  variant: GatedMetricIndicatorVariant;
}): string {
  if (variant === GatedMetricIndicatorVariant.Banner) {
    return copy.deliveryBannerExplanation;
  }
  if (scope === GitHubConnectScope.List) {
    return copy.listUnavailableExplanation;
  }
  return copy.gatedMetricExplanation;
}
