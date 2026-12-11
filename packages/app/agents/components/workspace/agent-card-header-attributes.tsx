"use client";

import type { AgentComponent } from "@repo/api/src/types/agent-component";
import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "@repo/api/src/types/loc-metric-definitions";
import {
  buildGridTableCardHeaderFields,
  GridTableCardHeaderFields,
  type GridTableColumn,
} from "@repo/design-system/components/ui/grid-table";
import type { ReactNode } from "react";

export const AGENT_CARD_HEADER_ATTRIBUTE_IDS = ["type", "metric"] as const;

export function AgentCardHeaderAttributes({
  columns,
  item,
  labelledAttributes,
  renderCellForItem,
  showMetric,
  showType,
}: {
  columns: readonly GridTableColumn[];
  item: AgentComponent;
  labelledAttributes?: boolean;
  renderCellForItem: (columnId: string, item: AgentComponent) => ReactNode;
  showMetric: boolean;
  showType: boolean;
}): ReactNode {
  if (labelledAttributes) {
    const shown = { metric: showMetric, type: showType };
    return (
      <GridTableCardHeaderFields
        fields={buildGridTableCardHeaderFields(
          columns,
          AGENT_CARD_HEADER_ATTRIBUTE_IDS.filter((id) => shown[id]),
          renderCellForItem,
          item
        )}
      />
    );
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {showType ? renderCellForItem("type", item) : null}
      {showMetric ? (
        <span className="flex min-w-0 items-center gap-1">
          <span className="text-muted-foreground text-xs">
            {
              LOC_METRIC_DEFINITION[LocMetricDefinitionId.ComponentLinesChanged]
                .label
            }
          </span>
          {renderCellForItem("metric", item)}
        </span>
      ) : null}
    </div>
  );
}
