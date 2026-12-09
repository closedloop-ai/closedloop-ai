"use client";

import { ListEmptyReason } from "@repo/api/src/list-empty-state";
import { renderListLoadingBody } from "../../shared/components/list-loading-body";
import type { LoadingStallPhase } from "../../shared/lib/loading-stall-phase";
import {
  type BranchesListState,
  BranchesListStateKind,
} from "../lib/branch-list-state";
import { BRANCHES_LIST_LOADING_COPY } from "../lib/branches-list-loading-labels";
import {
  BranchesEmptyState,
  BranchesEmptyVariant,
} from "./branches-empty-state";
import {
  type BranchesStallCta,
  BranchesStallCtaSlot,
} from "./branches-stall-cta";

export function BranchesListStateView({
  onRetry,
  onShowAllTime,
  stallCta,
  stallPhase = "none",
  state,
}: Readonly<{
  onRetry: () => void;
  onShowAllTime: () => void;
  stallCta?: BranchesStallCta;
  stallPhase?: LoadingStallPhase;
  state: Exclude<
    BranchesListState,
    { kind: typeof BranchesListStateKind.Rows }
  >;
}>) {
  if (state.kind === BranchesListStateKind.Loading) {
    return renderListLoadingBody({
      copy: BRANCHES_LIST_LOADING_COPY,
      hasData: false,
      isLoading: true,
      loadingLabel: undefined,
      stallAction: <BranchesStallCtaSlot {...stallCta} />,
      stallPhase,
    });
  }
  if (state.reason === ListEmptyReason.Unavailable) {
    return (
      <div className="px-4">
        <BranchesEmptyState
          onRetry={onRetry}
          variant={BranchesEmptyVariant.Unavailable}
        />
      </div>
    );
  }
  if (state.reason === ListEmptyReason.Filtered) {
    return (
      <BranchesEmptyState
        onShowAllTime={state.offerShowAllTime ? onShowAllTime : undefined}
        variant={BranchesEmptyVariant.NoMatches}
      />
    );
  }
  return <BranchesEmptyState variant={BranchesEmptyVariant.NoBranches} />;
}
