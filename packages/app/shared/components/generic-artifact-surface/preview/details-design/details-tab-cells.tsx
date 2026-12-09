"use client";

import type { ReactNode } from "react";
import { LinkPillCell } from "./details-design-cells";

export type DetailsPullRequest = {
  number: number;
  title: string;
  href: string | null;
  state: ReactNode;
};

export function PullRequestDetailsCell({
  pullRequest,
}: {
  pullRequest: DetailsPullRequest;
}) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <LinkPillCell
        item={{ href: pullRequest.href, label: `#${pullRequest.number}` }}
      />
      <span className="min-w-0 truncate" title={pullRequest.title}>
        {pullRequest.title}
      </span>
      <span className="shrink-0">{pullRequest.state}</span>
    </span>
  );
}
