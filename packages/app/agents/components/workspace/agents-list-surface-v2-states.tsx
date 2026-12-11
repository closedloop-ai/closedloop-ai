"use client";

import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import type { LucideIcon } from "lucide-react";
import { renderListLoadingBody } from "../../../shared/components/list-loading-body";
import { ListReadErrorAlert } from "../../../shared/components/list-read-error-alert";
import { CompleteSurfaceState } from "../../../shared/lib/complete-surface-contract";
import type { AgentsListSurfaceV2ViewModel } from "../../hooks/use-agents-list-surface-v2-view-model";
import type { AgentsTypeTabValue } from "../../lib/agents-empty-state-copy";
import {
  AGENTS_LIST_LOADING_COPY,
  AGENTS_LIST_READ_ERROR_DESCRIPTION,
  AGENTS_LIST_READ_ERROR_TITLE,
} from "../../lib/agents-list-state-copy";
import { AGENTS_TYPE_TAB_OPTIONS } from "../../lib/agents-type-tab-vocabulary";

export function AgentsListSurfaceV2States({
  model,
}: {
  model: AgentsListSurfaceV2ViewModel;
}) {
  switch (model.state) {
    case CompleteSurfaceState.Loading:
      return renderListLoadingBody({
        copy: AGENTS_LIST_LOADING_COPY,
        hasData: false,
        isLoading: true,
        loadingLabel: undefined,
        stallPhase: "none",
      });

    case CompleteSurfaceState.Error:
      return (
        <div className="px-4 py-6">
          <ListReadErrorAlert
            description={AGENTS_LIST_READ_ERROR_DESCRIPTION}
            title={AGENTS_LIST_READ_ERROR_TITLE}
          />
        </div>
      );

    case CompleteSurfaceState.Ready:
      return null;

    case CompleteSurfaceState.FilteredEmpty:
    case CompleteSurfaceState.GenuineEmpty:
      return (
        <EmptyState
          icon={agentsTabIcon(model.activeKindTab)}
          size="compact"
          title={model.emptyMessage}
        />
      );

    case CompleteSurfaceState.Partial:
    case CompleteSurfaceState.Unavailable:
      return null;

    default: {
      const _exhaustive: never = model.state;
      return null;
    }
  }
}

function agentsTabIcon(tab: AgentsTypeTabValue): LucideIcon {
  const option =
    AGENTS_TYPE_TAB_OPTIONS.find((candidate) => candidate.value === tab) ??
    AGENTS_TYPE_TAB_OPTIONS[0];
  return option.icon;
}
