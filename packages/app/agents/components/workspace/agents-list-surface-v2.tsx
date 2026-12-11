"use client";

import { ListSurface } from "../../../shared/components/list-surface/list-surface";
import { CompleteSurfaceState } from "../../../shared/lib/complete-surface-contract";
import { useAgentsListSurfaceV2ViewModel } from "../../hooks/use-agents-list-surface-v2-view-model";
import { AGENTS_LIST_LOADING_COPY } from "../../lib/agents-list-state-copy";
import { AgentsListSurfaceV2Metrics } from "./agents-list-surface-v2-metrics";
import { AgentsListSurfaceV2Pagination } from "./agents-list-surface-v2-pagination";
import type { AgentsListSurfaceV2Props } from "./agents-list-surface-v2-props";
import { AgentsListSurfaceV2Rows } from "./agents-list-surface-v2-rows";
import { AgentsListSurfaceV2States } from "./agents-list-surface-v2-states";
import { AgentsListSurfaceV2Toolbar } from "./agents-list-surface-v2-toolbar";

export function AgentsListSurfaceV2({
  getComponentHref,
  persistKey,
}: AgentsListSurfaceV2Props) {
  const model = useAgentsListSurfaceV2ViewModel(persistKey);

  return (
    <div
      className="flex h-full min-h-0 flex-1 flex-col"
      data-testid={AGENTS_LIST_SURFACE_V2_TEST_ID}
    >
      <ListSurface
        capabilities={{
          frame: { className: "flex-1" },
          pagination: {
            footer: model.paginationVisible ? (
              <AgentsListSurfaceV2Pagination model={model} />
            ) : undefined,
          },
          scroll: { testId: AGENTS_LIST_SURFACE_V2_SCROLL_TEST_ID },
          summary: <AgentsListSurfaceV2Metrics model={model} />,
          table: (mode) =>
            model.state === CompleteSurfaceState.Ready ||
            model.state === CompleteSurfaceState.Loading ? (
              <AgentsListSurfaceV2Rows
                getComponentHref={getComponentHref}
                loadingRowsLabel={
                  model.state === CompleteSurfaceState.Loading
                    ? AGENTS_LIST_LOADING_COPY.loadingLabel
                    : undefined
                }
                mode={mode}
                model={model}
              />
            ) : (
              <AgentsListSurfaceV2States model={model} />
            ),
          toolbar: (mode) => (
            <AgentsListSurfaceV2Toolbar mode={mode} model={model} />
          ),
        }}
      />
    </div>
  );
}

export const AGENTS_LIST_SURFACE_V2_TEST_ID = "agents-list-surface-v2";

export const AGENTS_LIST_SURFACE_V2_SCROLL_TEST_ID =
  "agents-list-surface-v2-scroll";
