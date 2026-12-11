import {
  AgentComponentGroupBy,
  AgentComponentKind,
  AgentComponentSortDir,
  AgentComponentSortKey,
  AgentMetricMode,
  Harness,
} from "@repo/api/src/types/agent-component";
import type { AgentComponentFilters } from "@repo/api/src/utils/agent-component-reduce";
import { TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { ViewStateAxis } from "@repo/app/shared/lib/view-state-axes";
import {
  rosterCoverage,
  rosterMember,
} from "@repo/app/shared/remembered-view/facet-list-field";
import type { RememberedUniverses } from "@repo/app/shared/remembered-view/remembered-view-policy";
import {
  contractHarness,
  useStoreWriteSpy,
} from "@repo/app/shared/remembered-view/testing/contract-harness";
import type { RememberedViewContractHarness } from "@repo/app/shared/remembered-view/testing/remembered-view-contract";
import { useCallback } from "react";
import { DateRange } from "../../shared/lib/format-utils";
import { useAgentComponentsViewState } from "../hooks/use-agent-components-view-state";
import { useAgentsRememberedView } from "../hooks/use-agents-remembered-view";
import {
  AGENTS_REMEMBERED_VIEW,
  AGENTS_UNIVERSE_FACETS,
  type AgentsRememberedFields,
} from "../lib/agents-remembered-view";
import { AGENTS_SAVED_VIEW_VERSION } from "../lib/agents-saved-view-migration";
import { agentsViewMenuProbe } from "./agents-view-menu-probe";

const PERSIST_KEY = "contract";

const RECORD_REST = {
  groupBy: AgentComponentGroupBy.None,
  metricMode: AgentMetricMode.LocPerDollar,
  viewStateVersions: { [ViewStateAxis.Sort]: AGENTS_SAVED_VIEW_VERSION },
  sortKey: AgentComponentSortKey.Invocations,
  sortDir: AgentComponentSortDir.Desc,
  hiddenColumns: [],
  columnOrder: [],
  columnWidths: {},
};

const SAMPLE_FILTERS: AgentComponentFilters = {
  collaborators: ["alex"],
  harnesses: [Harness.Claude],
  kinds: [],
  search: "",
  sources: ["acme/agents"],
};

export const AGENTS_CONTRACT_HARNESS: RememberedViewContractHarness<AgentsRememberedFields> =
  contractHarness(AGENTS_REMEMBERED_VIEW, PERSIST_KEY, {
    alternates: {
      filters: {
        collaborators: ["blair"],
        harnesses: [Harness.Codex],
        kinds: [],
        search: "",
        sources: [],
      },
      kind: AgentComponentKind.Tool,
      pageSize: 100,
      timeRange: DateRange.Last90Days,
    },
    corrupt: {
      filters: "alex",
      kind: AgentComponentKind.Orchestration,
      pageSize: "lots",
      timeRange: "14d",
    },
    flags: [TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY],
    links: [
      {
        search: `kind=${AgentComponentKind.Hook}`,
        values: { kind: AgentComponentKind.Hook },
      },
    ],
    oldLinks: [
      {
        search: "kind=subagent",
        values: { kind: AgentComponentKind.Subagent },
      },
      { search: "kind=command", values: { kind: AgentComponentKind.Command } },
      { search: "kind=skill", values: { kind: AgentComponentKind.Skill } },
      { search: "kind=plugin", values: { kind: AgentComponentKind.Plugin } },
      { search: "kind=mcp", values: { kind: AgentComponentKind.Mcp } },
      { search: "kind=tool", values: { kind: AgentComponentKind.Tool } },
    ],
    optionsMenu: agentsViewMenuProbe(PERSIST_KEY),
    samples: {
      filters: SAMPLE_FILTERS,
      kind: AgentComponentKind.Skill,
      pageSize: 25,
      timeRange: DateRange.Last30Days,
    },
    universe: {
      expected: SAMPLE_FILTERS,
      field: "filters",
      members: new Set([
        ...AGENTS_UNIVERSE_FACETS.map((facet) =>
          rosterCoverage<AgentComponentFilters>(facet)
        ),
        rosterMember<AgentComponentFilters>("collaborators", "alex"),
        rosterMember<AgentComponentFilters>("sources", "acme/agents"),
        rosterMember<AgentComponentFilters>("harnesses", Harness.Claude),
      ]),
      stored: { ...SAMPLE_FILTERS, collaborators: ["alex", "departed"] },
    },
    tableRecord: {
      encode: ({ pageSize, ...remembered }) => ({
        ...remembered,
        ...RECORD_REST,
        pageSize,
      }),
    },
    useSurface: useAgentsSurface,
  });

function useAgentsSurface(
  universes?: RememberedUniverses<AgentsRememberedFields>
) {
  const viewState = useAgentComponentsViewState(PERSIST_KEY);
  const { store, storeWrites } = useStoreWriteSpy(viewState.rememberedStore);
  const remembered = useAgentsRememberedView(
    { ...viewState, rememberedStore: store },
    universes
  );
  const { changeFilters, changeTimeRange, selectKind } = remembered;
  const set = useCallback(
    (field: keyof AgentsRememberedFields, value: unknown) => {
      if (field === "pageSize" && typeof value === "number") {
        store.write({ pageSize: value });
        return;
      }
      const { fields } = AGENTS_REMEMBERED_VIEW;
      const kind = fields.kind.parse(value);
      const filters = fields.filters.parse(value);
      const timeRange = fields.timeRange.parse(value);
      if (field === "kind" && kind !== undefined) {
        selectKind(kind);
      } else if (field === "filters" && filters !== undefined) {
        changeFilters(filters);
      } else if (field === "timeRange" && timeRange !== undefined) {
        changeTimeRange(timeRange);
      }
    },
    [changeFilters, changeTimeRange, selectKind, store]
  );
  return {
    isReady: remembered.isReady,
    reset: remembered.resetView,
    set,
    storeWrites,
    value: remembered.value,
  };
}
