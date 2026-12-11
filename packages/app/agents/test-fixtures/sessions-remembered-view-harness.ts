import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
} from "@repo/app/agents/lib/session-filter-adapter";
import {
  SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
  SESSIONS_SAVED_VIEW_VERSION,
} from "@repo/app/agents/lib/sessions-saved-view-migration";
import {
  SESSIONS_DEFAULT_HIDDEN_COLUMN_IDS,
  SESSIONS_OWNER_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
} from "@repo/app/agents/lib/sessions-table-columns";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import {
  type TableCollapsedGroups,
  tableGroupingAxisKey,
} from "@repo/app/shared/lib/table-collapsed-groups";
import { ViewStateAxis } from "@repo/app/shared/lib/view-state-axes";
import {
  rosterCoverage,
  rosterMember,
} from "@repo/app/shared/remembered-view/facet-list-field";
import type { RememberedValues } from "@repo/app/shared/remembered-view/remembered-view-field";
import type { RememberedUniverses } from "@repo/app/shared/remembered-view/remembered-view-policy";
import {
  contractHarness,
  useStoreWriteSpy,
} from "@repo/app/shared/remembered-view/testing/contract-harness";
import type { RememberedViewContractHarness } from "@repo/app/shared/remembered-view/testing/remembered-view-contract";
import { DEFAULT_TABLE_PAGE_SIZE } from "@repo/design-system/components/ui/table-page-size-select";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { useCallback } from "react";
import { sessionsCustomFieldColumnId } from "../components/sessions/sessions-list-custom-fields";
import { useSessionsRememberedView } from "../hooks/use-sessions-remembered-view";
import { useSessionsViewState } from "../hooks/use-sessions-view-state";
import { SessionGroupBy } from "../lib/session-grouping";
import {
  type SessionsRememberedFields,
  SessionsRosterFacet,
} from "../lib/sessions-remembered-fields";
import {
  SESSIONS_REMEMBERED_VIEW,
  sessionsRememberedGrouping,
} from "../lib/sessions-remembered-view";
import { sessionsOptionsMenuProbe } from "./sessions-options-menu-page";

type SessionsValues = RememberedValues<SessionsRememberedFields>;

const PERSIST_KEY = "contract";
const BY_STATUS_THEN_OWNER = grouping(
  SESSIONS_STATUS_COLUMN_ID,
  SESSIONS_OWNER_COLUMN_ID
);
const BY_OWNER_THEN_STATUS = grouping(
  SESSIONS_OWNER_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID
);
const BY_OWNER = grouping(SESSIONS_OWNER_COLUMN_ID, null);
const CUSTOM_FIELD_F1 = sessionsCustomFieldColumnId("f1");
const CUSTOM_FIELD_F2 = sessionsCustomFieldColumnId("f2");

export const SESSIONS_CONTRACT_HARNESS: RememberedViewContractHarness<SessionsRememberedFields> =
  contractHarness(SESSIONS_REMEMBERED_VIEW, PERSIST_KEY, {
    alternates: {
      collapsedGroups: collapsed(BY_OWNER_THEN_STATUS, ["Alex"]),
      customFieldFilters: [[CUSTOM_FIELD_F2, { kind: "range", min: 1 }]],
      facetFilters: {
        ...DEFAULT_SESSION_FACET_FILTERS,
        statuses: [SESSION_STATUS.ACTIVE],
      },
      groupBy: SessionGroupBy.Owner,
      hiddenCustomFieldColumnIds: [CUSTOM_FIELD_F2],
      selectedUserId: "user_alternate",
      subGrouping: BY_OWNER_THEN_STATUS,
    },
    corrupt: {
      collapsedGroups: "Alex",
      customFieldFilters: "f1",
      facetFilters: 7,
      groupBy: "galaxy",
      hiddenCustomFieldColumnIds: CUSTOM_FIELD_F1,
      selectedUserId: 42,
      subGrouping: { primary: "nope" },
    },
    links: [
      {
        search: "status=inactive&userId=user_link",
        values: {
          facetFilters: {
            ...DEFAULT_SESSION_FACET_FILTERS,
            statuses: [SESSION_STATUS.INACTIVE],
          },
          selectedUserId: "user_link",
        },
      },
      {
        search: "group=owner:asc&collapsed=Alex",
        values: {
          collapsedGroups: {
            ...collapsed(BY_STATUS_THEN_OWNER, [SESSION_STATUS.ERROR]),
            ...collapsed(BY_OWNER, ["Alex"]),
          },
          groupBy: SessionGroupBy.Owner,
          subGrouping: BY_OWNER,
        },
      },
    ],
    oldLinks: [
      {
        search: "status=waiting&status=error",
        values: {
          facetFilters: {
            ...DEFAULT_SESSION_FACET_FILTERS,
            statuses: [SESSION_STATUS.ERROR],
          },
        },
      },
    ],
    optionsMenu: sessionsOptionsMenuProbe(PERSIST_KEY),
    samples: {
      collapsedGroups: collapsed(BY_STATUS_THEN_OWNER, [SESSION_STATUS.ERROR]),
      customFieldFilters: [
        [CUSTOM_FIELD_F1, { kind: "options", selectedValues: ["a"] }],
      ],
      facetFilters: {
        ...DEFAULT_SESSION_FACET_FILTERS,
        statuses: [SESSION_STATUS.ERROR],
      },
      groupBy: SessionGroupBy.Status,
      hiddenCustomFieldColumnIds: [CUSTOM_FIELD_F1],
      selectedUserId: "user_sample",
      subGrouping: BY_STATUS_THEN_OWNER,
    },
    universe: {
      expected: {
        ...DEFAULT_SESSION_FACET_FILTERS,
        statuses: [SESSION_STATUS.ERROR],
        userIds: ["user_alice"],
      },
      field: "facetFilters",
      members: new Set([
        rosterCoverage<SessionFacetFilters>(SessionsRosterFacet.Owners),
        rosterMember<SessionFacetFilters>(
          SessionsRosterFacet.Owners,
          "user_alice"
        ),
      ]),
      stored: {
        ...DEFAULT_SESSION_FACET_FILTERS,
        statuses: [SESSION_STATUS.ERROR],
        userIds: ["user_alice", "user_gone"],
      },
    },
    tableRecord: {
      encode: (remembered) => ({ ...remembered, ...RECORD_REST }),
    },
    useSurface: useSessionsSurface,
  });

function useSessionsSurface(
  universes?: RememberedUniverses<SessionsRememberedFields>
) {
  const record = useSessionsViewState(PERSIST_KEY);
  const { store, storeWrites } = useStoreWriteSpy(record.rememberedStore);
  const view = useSessionsRememberedView({
    ownerScope: true,
    store,
    universes,
  });
  const { rememberedView, viewMemory } = view;
  const set = useCallback(
    <K extends keyof SessionsValues>(field: K, next: SessionsValues[K]) => {
      const values: SessionsValues = { ...rememberedView.value, [field]: next };
      const localView = {
        ...viewMemory.localView,
        grouping: sessionsRememberedGrouping(rememberedView.value),
      };
      switch (field) {
        case "facetFilters":
          view.setFacetFilters(values.facetFilters);
          return;
        case "selectedUserId":
          rememberedView.setSelectedUserId(values.selectedUserId);
          return;
        case "groupBy":
          view.setGroupBy(values.groupBy);
          return;
        case "subGrouping":
          viewMemory.setLocalView({
            ...localView,
            grouping: values.subGrouping,
          });
          return;
        case "collapsedGroups":
          viewMemory.setCollapsedGroups(values.collapsedGroups);
          return;
        case "customFieldFilters":
          viewMemory.setLocalView({
            ...localView,
            customFieldFilters: new Map(values.customFieldFilters),
          });
          return;
        default:
          viewMemory.setLocalView({
            ...localView,
            hiddenCustomFieldColumnIds: new Set(
              values.hiddenCustomFieldColumnIds
            ),
          });
      }
    },
    [rememberedView, view, viewMemory]
  );
  return {
    isReady: view.isReady,
    reset: view.resetView,
    set,
    storeWrites,
    value: rememberedView.value,
  };
}

const RECORD_REST = {
  dateRange: DEFAULT_DATE_RANGE,
  viewStateVersions: {
    [ViewStateAxis.ColumnOrder]: SESSIONS_SAVED_VIEW_VERSION,
    [ViewStateAxis.HiddenColumns]: SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
  },
  hiddenSummaryCards: [],
  secondarySorts: [],
  sortKey: null,
  sortDir: "desc",
  hiddenColumns: SESSIONS_DEFAULT_HIDDEN_COLUMN_IDS,
  columnOrder: [],
  columnWidths: {},
  pageSize: DEFAULT_TABLE_PAGE_SIZE,
};

function grouping(
  primary: string,
  secondary: string | null
): TableGroupingState {
  return {
    primary: {
      fieldId: primary,
      order: TableGroupOrder.Ascending,
      showEmptyGroups: false,
    },
    secondary:
      secondary === null
        ? EMPTY_TABLE_GROUPING.secondary
        : {
            fieldId: secondary,
            order: TableGroupOrder.Ascending,
            showEmptyGroups: false,
          },
  };
}

function collapsed(
  axisOf: TableGroupingState,
  keys: string[]
): TableCollapsedGroups {
  return { [tableGroupingAxisKey(axisOf) ?? ""]: keys };
}
