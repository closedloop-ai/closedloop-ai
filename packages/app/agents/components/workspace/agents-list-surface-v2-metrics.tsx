"use client";

import { CompleteSurfaceState } from "../../../shared/lib/complete-surface-contract";
import type { AgentsListSurfaceV2ViewModel } from "../../hooks/use-agents-list-surface-v2-view-model";
import { AgentsSummaryCards } from "./agents-summary-cards";

type StripTreatment = "counted" | "failed" | "loading";

const STRIP_TREATMENT: Record<CompleteSurfaceState, StripTreatment> = {
  [CompleteSurfaceState.Loading]: "loading",
  [CompleteSurfaceState.Unavailable]: "failed",
  [CompleteSurfaceState.Error]: "failed",
  [CompleteSurfaceState.Partial]: "counted",
  [CompleteSurfaceState.FilteredEmpty]: "counted",
  [CompleteSurfaceState.GenuineEmpty]: "counted",
  [CompleteSurfaceState.Ready]: "counted",
};

export function AgentsListSurfaceV2Metrics({
  model,
}: {
  model: AgentsListSurfaceV2ViewModel;
}) {
  const treatment = STRIP_TREATMENT[model.state];

  return (
    <AgentsSummaryCards
      current={model.summaryCurrent}
      deltaLabel={model.deltaLabel}
      isError={treatment === "failed"}
      isLoading={treatment === "loading"}
      previous={model.summaryPrevious}
    />
  );
}
