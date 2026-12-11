"use client";

import type {
  BranchPageDetail,
  BranchPrState,
} from "@repo/api/src/types/branch";
import { BranchLinkedArtifactCollectionState } from "@repo/api/src/types/branch";
import { observedPullRequestState } from "@repo/api/src/types/branch-associated-pull-request";
import { GitHubPRState } from "@repo/api/src/types/github";
import { getLabelForSlug } from "@repo/app/documents/lib/document-navigation";
import { Chip } from "@repo/design-system/components/ui/chip";
import { Link } from "@repo/navigation/link";
import {
  ExternalLinkIcon,
  FileTextIcon,
  GitPullRequestIcon,
} from "lucide-react";
import { useState } from "react";
import {
  BRANCH_NO_PULL_REQUEST_OPENED,
  BRANCH_PULL_REQUEST_UNCONFIRMED_LABEL,
} from "../../lib/branch-outcome-copy";
import { PrDescriptionMarkdown } from "../pr-comment-markdown";

export type BranchDeliveredPanelProps = {
  detail: BranchPageDetail;
  getArtifactHref?: (slug: string) => string | null;
  part?: BranchDeliveredPanelPart;
};

export const BranchDeliveredPanelPart = {
  All: "all",
  LinkedArtifacts: "linked-artifacts",
  PullRequest: "pull-request",
} as const;
export type BranchDeliveredPanelPart =
  (typeof BranchDeliveredPanelPart)[keyof typeof BranchDeliveredPanelPart];

const DELIVERED_PANEL_TITLE: Record<BranchDeliveredPanelPart, string | null> = {
  [BranchDeliveredPanelPart.All]: "What was delivered",
  [BranchDeliveredPanelPart.LinkedArtifacts]: "Linked artifacts",
  [BranchDeliveredPanelPart.PullRequest]: null,
};

const PR_STATE_CHIP: Record<
  BranchPrState,
  { label: string; variant: "info" | "success" | "muted" }
> = {
  [GitHubPRState.Open]: { label: "Open", variant: "info" },
  [GitHubPRState.Merged]: { label: "Merged", variant: "success" },
  [GitHubPRState.Closed]: { label: "Closed", variant: "muted" },
};
const ABSOLUTE_HTTP_HREF = /^https?:\/\//;

function LinkedArtifactRowBody({
  slug,
  kindLabel,
}: {
  slug: string;
  kindLabel: string;
}) {
  return (
    <>
      <span className="bq-ctx-iss-key font-mono">
        <FileTextIcon aria-hidden className="mr-1 inline size-3" />
        {slug}
      </span>
      <span className="bq-ctx-iss-title">{kindLabel}</span>
    </>
  );
}

function LinkedArtifactRow({
  slug,
  href,
}: {
  slug: string;
  href: string | null;
}) {
  const kindLabel = getLabelForSlug(slug) ?? "Artifact";
  if (!href) {
    return (
      <div className="bq-ctx-issue">
        <LinkedArtifactRowBody kindLabel={kindLabel} slug={slug} />
      </div>
    );
  }
  if (ABSOLUTE_HTTP_HREF.test(href)) {
    return (
      <a
        aria-label={`${kindLabel} ${slug}`}
        className="bq-ctx-issue bq-ctx-issue-link"
        href={href}
        rel="noreferrer"
        target="_blank"
      >
        <LinkedArtifactRowBody kindLabel={kindLabel} slug={slug} />
      </a>
    );
  }
  return (
    <Link
      aria-label={`${kindLabel} ${slug}`}
      className="bq-ctx-issue bq-ctx-issue-link"
      href={href}
    >
      <LinkedArtifactRowBody kindLabel={kindLabel} slug={slug} />
    </Link>
  );
}

function LinkedArtifacts({
  detail,
  getArtifactHref,
}: {
  detail: BranchPageDetail;
  getArtifactHref?: (slug: string) => string | null;
}) {
  if (detail.linkedArtifacts.length === 0) {
    return (
      <div>
        <p className="bq-ctx-empty-hint">
          {detail.linkedArtifactsCollection?.state ===
          BranchLinkedArtifactCollectionState.Complete
            ? "No linked artifacts."
            : "Linked artifacts are unavailable."}
        </p>
        <ArtifactCoverageNote detail={detail} />
      </div>
    );
  }
  return (
    <div>
      <div className="bq-ctx-issues">
        {detail.linkedArtifacts.map((artifact) => (
          <LinkedArtifactRow
            href={getArtifactHref?.(artifact.slug) ?? null}
            key={artifact.slug}
            slug={artifact.slug}
          />
        ))}
      </div>
      <ArtifactCoverageNote detail={detail} />
    </div>
  );
}

function PullRequest({ detail }: { detail: BranchPageDetail }) {
  const [open, setOpen] = useState(false);
  const selected = detail.selectedPullRequest;
  const prNumber = selected ? selected.number : detail.prNumber;
  const hasPr = prNumber != null;
  const bodySource = selected?.body ?? detail.prBody;
  const body = bodySource?.trim() ? bodySource : null;
  const prState = selected
    ? observedPullRequestState(selected)
    : detail.prState;
  const stateChip = pullRequestStateChip(hasPr, prState);
  const prUrl = selected ? selected.url : detail.prUrl;
  const prTitle = selected ? selected.title : detail.prTitle;

  return (
    <div className="bq-ctx-pr">
      <div className="bq-ctx-prhead">
        <GitPullRequestIcon aria-hidden className="size-3.5" />
        <span className="bq-ctx-prlabel">Pull request</span>
        {hasPr ? (
          <span className="bq-ctx-prnum font-mono">#{prNumber}</span>
        ) : null}
        {stateChip ? (
          <Chip size="sm" variant={stateChip.variant}>
            {stateChip.label}
          </Chip>
        ) : null}
        {prUrl ? (
          <a
            aria-label={`Open pull request #${prNumber} on GitHub`}
            className="ml-auto text-muted-foreground hover:text-foreground"
            href={prUrl}
            rel="noreferrer"
            target="_blank"
          >
            <ExternalLinkIcon aria-hidden className="size-3.5" />
          </a>
        ) : null}
      </div>
      {hasPr && prTitle ? (
        <p className="mb-1.5 font-medium text-sm">{prTitle}</p>
      ) : null}
      {body ? (
        <>
          <div
            className={open ? "bq-ctx-prbody" : "bq-ctx-prbody clamped"}
            inert={!open}
          >
            <PrDescriptionMarkdown text={body} />
          </div>
          <button
            aria-expanded={open}
            className="bq-ctx-more"
            onClick={() => setOpen((value) => !value)}
            type="button"
          >
            {open ? "Show less" : "Show full description"}
          </button>
        </>
      ) : (
        <p className="bq-ctx-empty-t">
          {hasPr
            ? `Pull request #${prNumber} has no description captured yet.`
            : BRANCH_NO_PULL_REQUEST_OPENED}
        </p>
      )}
    </div>
  );
}

function ArtifactCoverageNote({ detail }: { detail: BranchPageDetail }) {
  const state = detail.linkedArtifactsCollection?.state;
  if (state !== BranchLinkedArtifactCollectionState.Incomplete) {
    return null;
  }
  return (
    <p className="mt-2 text-muted-foreground text-xs">
      The linked artifact list includes only the relationships we could verify.
    </p>
  );
}

export function BranchDeliveredPanel({
  detail,
  getArtifactHref,
  part = BranchDeliveredPanelPart.All,
}: BranchDeliveredPanelProps) {
  const title = DELIVERED_PANEL_TITLE[part];
  return (
    <section className="bq-ctx">
      {title ? (
        <div className="bq-sec-head">
          <span className="bq-sec-title">{title}</span>
        </div>
      ) : null}
      {part === BranchDeliveredPanelPart.PullRequest ? null : (
        <LinkedArtifacts detail={detail} getArtifactHref={getArtifactHref} />
      )}
      {part === BranchDeliveredPanelPart.LinkedArtifacts ? null : (
        <PullRequest detail={detail} />
      )}
    </section>
  );
}

function pullRequestStateChip(
  hasPullRequest: boolean,
  prState: BranchPrState | null
): { label: string; variant: "info" | "success" | "muted" } | null {
  if (prState != null) {
    return PR_STATE_CHIP[prState];
  }
  if (!hasPullRequest) {
    return null;
  }
  return { label: BRANCH_PULL_REQUEST_UNCONFIRMED_LABEL, variant: "muted" };
}
