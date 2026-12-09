import {
  type AgentComponent,
  AgentComponentSortKey,
} from "@repo/api/src/types/agent-component";
import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "@repo/api/src/types/loc-metric-definitions";
import { AGENT_COMPONENT_AUTHORS_LABEL } from "@repo/app/agents/lib/agent-component-authors";
import {
  ROW_ACTIONS_COLUMN,
  ROW_ACTIONS_COLUMN_ID,
} from "@repo/design-system/components/ui/grid-table";
import type { TableFieldOption } from "@repo/design-system/components/ui/table-toolbar-model";
import { resolveColumnLayout } from "@repo/design-system/lib/column-layout";
import { MIN_COLUMN_WIDTH_PX } from "@repo/design-system/lib/column-order";
import {
  type ColumnDefinition,
  ColumnFieldKind,
  type ColumnRegistry,
  createColumnRegistry,
} from "@repo/design-system/lib/column-registry";
import { hasVersionCountSignal } from "./agents-table-cells";

export const AGENTS_METRIC_COLUMN_TOOLTIP =
  "Lines changed per dollar spent. Higher is better.";

const COLUMN_DEFINITIONS: readonly ColumnDefinition[] = [
  {
    id: "type",
    label: "Type",
    kind: ColumnFieldKind.Choice,
    width: { default: 96 },
    sortable: true,
  },
  {
    id: "collaborators",
    label: AGENT_COMPONENT_AUTHORS_LABEL,
    kind: ColumnFieldKind.PersonList,
    width: { default: 168 },
    sortable: false,
  },
  {
    id: "source",
    label: "Source",
    kind: ColumnFieldKind.Reference,
    width: { default: 196 },
    sortable: true,
  },
  {
    id: "harness",
    label: "Harness",
    kind: ColumnFieldKind.Choice,
    width: { default: 120 },
    sortable: true,
  },
  {
    id: "metric",
    label:
      LOC_METRIC_DEFINITION[LocMetricDefinitionId.ComponentLinesChanged].label,
    kind: ColumnFieldKind.Number,
    width: { default: 132 },
    sortable: true,
    tooltip: AGENTS_METRIC_COLUMN_TOOLTIP,
  },
  {
    id: "invocations",
    label: "Invocations",
    kind: ColumnFieldKind.Number,
    width: { default: 132 },
    sortable: true,
  },
  {
    id: "sessions",
    label: "Sessions",
    kind: ColumnFieldKind.Number,
    width: { default: 108 },
    sortable: true,
  },
  {
    id: "versions",
    label: "Versions",
    kind: ColumnFieldKind.Number,
    width: { default: 104 },
    sortable: false,
  },
  {
    id: ROW_ACTIONS_COLUMN_ID,
    label: ROW_ACTIONS_COLUMN.label,
    ariaLabel: ROW_ACTIONS_COLUMN.ariaLabel,
    kind: ColumnFieldKind.Custom,
    width: { default: MIN_COLUMN_WIDTH_PX },
    hideable: false,
    movable: false,
    resizable: false,
  },
];
export const AGENTS_LEAD_COLUMN_LABEL = "Component";

export const AGENTS_SORTABLE_FIELDS: readonly TableFieldOption[] = [
  { id: AgentComponentSortKey.Name, label: AGENTS_LEAD_COLUMN_LABEL },
  ...COLUMN_DEFINITIONS.filter((definition) => definition.sortable).map(
    (definition) => ({ id: definition.id, label: definition.label })
  ),
];

export const AGENTS_COLUMN_REGISTRY = createColumnRegistry(COLUMN_DEFINITIONS);
export const AGENTS_MULTI_HARNESS_COLUMN_REGISTRY = createColumnRegistry(
  COLUMN_DEFINITIONS.map((definition) =>
    definition.id === "harness"
      ? { ...definition, width: { default: 168 } }
      : definition
  )
);

export function resolveAgentsColumnLayout({
  columnOrder,
  items,
  visibleColumns,
  registry,
}: {
  columnOrder?: readonly string[];
  items: readonly AgentComponent[];
  visibleColumns?: ReadonlySet<string>;
  registry: ColumnRegistry;
}) {
  const hiddenColumnIds = COLUMN_DEFINITIONS.filter(
    (definition) =>
      definition.id !== ROW_ACTIONS_COLUMN_ID &&
      ((visibleColumns !== undefined && !visibleColumns.has(definition.id)) ||
        (definition.id === "versions" && !items.some(hasVersionCountSignal)))
  ).map((definition) => definition.id);
  return resolveColumnLayout(
    registry,
    {
      columnOrder: columnOrder?.filter((id) => id !== ROW_ACTIONS_COLUMN_ID),
      hiddenColumnIds,
    },
    { leadingTracks: ["minmax(240px, 1fr)"] }
  );
}
