"use client";

import type { BranchPageDetail } from "@repo/api/src/types/branch";
import {
  BranchAssociatedPullRequestCompletenessState,
  type BranchSelectedPullRequestIdentity,
} from "@repo/api/src/types/branch-associated-pull-request";
import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import { SECTION_HEADER_TOGGLE_CLASS } from "@repo/design-system/components/ui/section-header";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  BRANCH_NO_PULL_REQUEST_OPENED,
  BRANCH_OUTCOME_BREAKDOWN_TITLE,
} from "../../lib/branch-outcome-copy";
import { BranchCostToMerge } from "../branch-cost-to-merge";
import { BranchLeadTimeWaterfall } from "../branch-lead-time-waterfall";
import {
  BranchPullRequestSelector,
  pullRequestCollectionDescription,
} from "../branch-pull-request-selector";
import {
  BranchDeliveredPanel,
  BranchDeliveredPanelPart,
} from "./branch-delivered-panel";
import {
  BranchLifecycleFamily,
  branchLifecycleFamily,
} from "./branch-lifecycle-outcome";
import { BranchLifecycleStateSummary } from "./branch-lifecycle-state-summary";
import { BranchPrStatusPanel } from "./branch-pr-status-panel";

type BranchLifecycleArtifactLayoutProps = {
  branch: BranchPageDetail;
  detail: BranchPageDetail;
  cycleDetail?: BranchPageDetail | null;
  now: number;
  filesPanel: ReactNode;
  getArtifactHref?: (slug: string) => string | null;
  onSelectionChange: (selection: BranchSelectedPullRequestIdentity) => void;
  pullRequestGroup?: ReactNode;
  selectedId: string | null;
  selectorDisabled?: boolean;
};

export function BranchLifecycleArtifactLayout({
  branch,
  detail,
  cycleDetail = detail,
  filesPanel,
  getArtifactHref,
  now,
  onSelectionChange,
  pullRequestGroup,
  selectedId,
  selectorDisabled = false,
}: BranchLifecycleArtifactLayoutProps) {
  const hasPullRequest =
    detail.selectedPullRequest != null || detail.prNumber != null;
  const [outcomeOpen, setOutcomeOpen] = useState(false);
  const family = branchLifecycleFamily(branch, now);
  const leadTimeOnCard =
    family === BranchLifecycleFamily.Merged &&
    detail.canonicalMetrics?.abandonmentTimeMs?.state ===
      BranchMetricAvailability.NotApplicable;
  const showOutcome =
    family !== BranchLifecycleFamily.InProgress && hasApplicableCycle(detail);
  const selectorShown = showSelector(branch);
  const singlePullRequestCaveat = selectorShown
    ? null
    : singlePullRequestDescription(branch, selectedId);
  const pullRequestTile = (
    <Tile>
      <BranchDeliveredPanel
        detail={detail}
        part={BranchDeliveredPanelPart.PullRequest}
      />
    </Tile>
  );

  return (
    <div className={`grid gap-4 ${TILE_CONTENT_RESET_CLASS}`}>
      <BranchLifecycleStateSummary
        branch={branch}
        detail={cycleDetail}
        now={now}
      />
      <TileRow>
        <Tile>
          <BranchDeliveredPanel
            detail={detail}
            getArtifactHref={getArtifactHref}
            part={BranchDeliveredPanelPart.LinkedArtifacts}
          />
        </Tile>
        <Tile>
          <BranchCostToMerge detail={detail} />
        </Tile>
      </TileRow>
      {selectorShown ? (
        <Tile>
          <BranchPullRequestSelector
            collection={branch.associatedPullRequests}
            disabled={selectorDisabled}
            onChange={onSelectionChange}
            selectedId={selectedId}
          />
          {hasPullRequest ? null : <NoPullRequestStatement detail={branch} />}
        </Tile>
      ) : null}
      {singlePullRequestCaveat ? (
        <p className="text-muted-foreground text-xs">
          {singlePullRequestCaveat}
        </p>
      ) : null}
      {pullRequestGroup ??
        (hasPullRequest ? (
          <>
            <Tile>
              {showOutcome ? (
                <BranchLeadTimeWaterfall
                  detail={detail}
                  hideTotal={leadTimeOnCard}
                />
              ) : (
                <CollapsedOutcomeBreakdown
                  detail={detail}
                  hideTotal={leadTimeOnCard}
                  onOpenChange={setOutcomeOpen}
                  open={outcomeOpen}
                />
              )}
            </Tile>
            {detail.selectedPullRequest ? (
              <TileRow>
                {pullRequestTile}
                <Tile>
                  <BranchPrStatusPanel detail={detail} />
                </Tile>
              </TileRow>
            ) : (
              pullRequestTile
            )}
            <Tile>{filesPanel}</Tile>
          </>
        ) : null)}
    </div>
  );
}

const TILE_CONTENT_RESET_CLASS = [
  "[&_.bq-costbd_.bq-sec-count]:hidden",
  "[&_.bq-sec-head]:mt-0!",
  "[&_section]:mt-0",
  "[&_.bq-ctx-pr]:border-0!",
  "[&_.bq-ctx-pr]:bg-transparent!",
  "[&_.bq-ctx-pr]:p-0!",
  "[&_.bq-cost-bar]:h-4!",
  "[&_.bq-cost-bar]:rounded-sm!",
  "[&_.bq-cost-sw]:size-3!",
  "[&_.bq-lead-track]:h-7!",
  "[&_.bq-lead-track]:rounded-md!",
  "[&_.bq-lead-pr-opened-marker]:h-9!",
  "[&_.bq-lead-ksw]:size-3!",
].join(" ");

function TileRow({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="grid gap-4 lg:grid-cols-2">{children}</div>;
}

function Tile({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="flex h-full min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-4">
      {children}
    </div>
  );
}

function NoPullRequestStatement({ detail }: { detail: BranchPageDetail }) {
  const collection = detail.associatedPullRequests;
  if (
    collection?.completeness.state !==
      BranchAssociatedPullRequestCompletenessState.Complete ||
    collection.items.length > 0
  ) {
    return null;
  }
  return <p className="bq-ctx-empty-t">{BRANCH_NO_PULL_REQUEST_OPENED}</p>;
}

function showSelector(detail: BranchPageDetail): boolean {
  const collection = detail.associatedPullRequests;
  return collection?.items.length !== 1 || collection.selectedId === null;
}

function hasApplicableCycle(detail: BranchPageDetail): boolean {
  const metrics = detail.canonicalMetrics;
  return [metrics?.leadTimeMs, metrics?.abandonmentTimeMs].some(
    (result) =>
      result !== undefined &&
      result.state !== BranchMetricAvailability.NotApplicable
  );
}

function CollapsedOutcomeBreakdown({
  detail,
  hideTotal,
  onOpenChange,
  open,
}: {
  detail: BranchPageDetail;
  hideTotal: boolean;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) {
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <div>
      <div className="bq-sec-head">
        <button
          aria-expanded={open}
          className={`flex items-center gap-2 ${SECTION_HEADER_TOGGLE_CLASS}`}
          onClick={() => onOpenChange(!open)}
          type="button"
        >
          <span className="bq-sec-title">{BRANCH_OUTCOME_BREAKDOWN_TITLE}</span>
          <Chevron aria-hidden className="size-4 shrink-0" />
        </button>
      </div>
      <div className="pt-3" hidden={!open}>
        <BranchLeadTimeWaterfall detail={detail} hideTotal={hideTotal} />
      </div>
    </div>
  );
}

function singlePullRequestDescription(
  branch: BranchPageDetail,
  selectedId: string | null
): string | null {
  const collection = branch.associatedPullRequests;
  const items = collection?.items ?? [];
  const selected =
    items.find((item) => item.id === selectedId) ?? items[0] ?? null;
  return pullRequestCollectionDescription(collection, selected);
}
