import { Harness } from "@repo/api/src/types/agent-component";
import {
  type AgentComponentFilters,
  DEFAULT_AGENT_COMPONENT_FILTERS,
} from "@repo/api/src/utils/agent-component-reduce";
import { TABLE_PAGE_SIZE_OPTIONS_EXTENDED } from "@repo/design-system/components/ui/table-page-size-select";
import { DATE_RANGES } from "../../shared/lib/format-utils";
import { WEB_SHELL_ROUTE_HREFS } from "../../shared/lib/primary-nav-destinations";
import { ShellNavigationRouteId } from "../../shared/lib/shell-navigation-contract";
import {
  rememberedTabField,
  rememberedTabUrlCodec,
} from "../../shared/lib/tab-remembered-view";
import {
  facetListField,
  type ListKey,
} from "../../shared/remembered-view/facet-list-field";
import { enumField } from "../../shared/remembered-view/field-kinds";
import { defineRememberedView } from "../../shared/remembered-view/remembered-view-declaration";
import { RememberedRecordSlot } from "../../shared/remembered-view/remembered-view-field";
import { type AgentsTypeTabValue, ALL_TYPES } from "./agents-empty-state-copy";
import {
  AGENTS_PAGE_SIZE,
  AGENTS_TIME_RANGE_DEFAULT,
} from "./agents-timeframe";
import { AGENTS_TYPE_TAB_VALUES } from "./agents-type-tab-vocabulary";

const INVENTORY_UNIT = "inventory";

const AGENTS_KIND_TAB = {
  defaultTab: ALL_TYPES,
  param: "kind",
  validTabs: AGENTS_TYPE_TAB_VALUES,
} as const;

export const AGENTS_UNIVERSE_FACETS = [
  "collaborators",
  "sources",
  "harnesses",
] as const satisfies readonly ListKey<AgentComponentFilters>[];

const AGENTS_REMEMBERED_FIELDS = {
  kind: rememberedTabField<AgentsTypeTabValue>({
    ...AGENTS_KIND_TAB,
    unit: INVENTORY_UNIT,
  }),
  filters: facetListField<AgentComponentFilters>({
    closed: { harnesses: new Set<string>(Object.values(Harness)) },
    default: DEFAULT_AGENT_COMPONENT_FILTERS,
    facets: AGENTS_UNIVERSE_FACETS,
    isActive: () => true,
    rosters: AGENTS_UNIVERSE_FACETS,
    unit: INVENTORY_UNIT,
  }),
  timeRange: enumField(DATE_RANGES, {
    default: AGENTS_TIME_RANGE_DEFAULT,
    unit: INVENTORY_UNIT,
  }),
  pageSize: enumField<number>(TABLE_PAGE_SIZE_OPTIONS_EXTENDED, {
    default: AGENTS_PAGE_SIZE,
    slot: RememberedRecordSlot.PageSize,
  }),
};

export type AgentsRememberedFields = typeof AGENTS_REMEMBERED_FIELDS;

export const AGENTS_REMEMBERED_VIEW =
  defineRememberedView<AgentsRememberedFields>({
    fields: AGENTS_REMEMBERED_FIELDS,
    id: "agents",
    keyPrefix: "agents:saved-view:",
    route: WEB_SHELL_ROUTE_HREFS[ShellNavigationRouteId.Agents],
    units: {
      [INVENTORY_UNIT]: {
        url: rememberedTabUrlCodec<AgentsRememberedFields>(
          "kind",
          AGENTS_KIND_TAB
        ),
      },
    },
  });
