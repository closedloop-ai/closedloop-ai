import { PRIORITY_FILTER_VALUES } from "@repo/api/src/types/priority-filter";
import { TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import type { TableCollapsedGroups } from "@repo/app/shared/lib/table-collapsed-groups";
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
import {
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { useCallback, useMemo } from "react";
import { useUrlSyncedBranchServerState } from "../hooks/use-branch-filter-state";
import { useBranchViewState } from "../hooks/use-branch-view-state";
import {
  branchGrouping,
  requiredAxisKey,
} from "../lib/__tests__/support/branch-grouping-fixtures";
import {
  type BranchFilters,
  BranchRowStatus,
  DEFAULT_BRANCH_FILTERS,
} from "../lib/branch-row";
import {
  BRANCHES_REMEMBERED_VIEW,
  type BranchesRememberedFields,
} from "../lib/branches-remembered-view";
import { branchesOptionsMenuProbe } from "./branches-options-menu-page";

const PERSIST_KEY = "contract";
const BY_OWNER = branchGrouping("owner", TableGroupOrder.Ascending);
const BY_REPO = branchGrouping("repo", TableGroupOrder.Descending);
const BY_STATUS = branchGrouping("status", TableGroupOrder.Descending);
const OWNED_BY_ALEX: BranchFilters = {
  ...DEFAULT_BRANCH_FILTERS,
  locMin: 10,
  owners: ["user:alex"],
  statuses: [BranchRowStatus.Open],
  tags: ["tag-kept"],
};
const IN_ACME_WEB: BranchFilters = {
  ...DEFAULT_BRANCH_FILTERS,
  priorities: [PRIORITY_FILTER_VALUES[0]],
  repos: ["acme/web"],
};

export const BRANCHES_CONTRACT_HARNESS: RememberedViewContractHarness<BranchesRememberedFields> =
  contractHarness(BRANCHES_REMEMBERED_VIEW, PERSIST_KEY, {
    alternates: {
      collapsedGroups: collapsed(BY_REPO, ["acme/web"]),
      filters: IN_ACME_WEB,
      grouping: BY_REPO,
      pageSize: 100,
    },
    corrupt: {
      collapsedGroups: "Alex",
      filters: "owner=alex",
      grouping: { primary: "author" },
      pageSize: "lots",
    },
    flags: [TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY],
    links: [
      {
        search: "group=status:desc&collapsed=merged",
        values: {
          collapsedGroups: {
            ...collapsed(BY_OWNER, ["Alex"]),
            ...collapsed(BY_STATUS, ["merged"]),
          },
          grouping: BY_STATUS,
        },
      },
      { search: "pageSize=100", values: { pageSize: 100 } },
      {
        search: "owner=user%3Asam&status=merged",
        values: {
          filters: {
            ...DEFAULT_BRANCH_FILTERS,
            owners: ["user:sam"],
            statuses: [BranchRowStatus.Merged],
          },
        },
      },
    ],
    optionsMenu: branchesOptionsMenuProbe(PERSIST_KEY),
    samples: {
      collapsedGroups: collapsed(BY_OWNER, ["Alex"]),
      filters: OWNED_BY_ALEX,
      grouping: BY_OWNER,
      pageSize: 50,
    },
    universe: {
      expected: OWNED_BY_ALEX,
      field: "filters",
      members: new Set([
        rosterCoverage<BranchFilters>("tags"),
        rosterMember<BranchFilters>("tags", "tag-kept"),
      ]),
      stored: { ...OWNED_BY_ALEX, tags: ["tag-kept", "tag-gone"] },
    },
    tableRecord: {
      encode: (remembered) => ({
        collapsedGroups: remembered.collapsedGroups,
        filters: remembered.filters,
        grouping: remembered.grouping,
        dateRange: "30d",
        hiddenSummaryCards: [],
        viewStateVersions: {},
        sortKey: "lastActivity",
        sortDir: "desc",
        hiddenColumns: [],
        columnOrder: [],
        columnWidths: {},
        pageSize: remembered.pageSize,
      }),
      keySuffix: ":approved",
    },
    useSurface: useBranchesSurface,
  });

function useBranchesSurface(
  universes?: RememberedUniverses<BranchesRememberedFields>
) {
  const view = useBranchViewState(PERSIST_KEY, true);
  const { applyArrangement } = view.remembered;
  const { store, storeWrites } = useStoreWriteSpy(view.remembered.store);
  const remembered = useMemo(
    () => ({ applyArrangement, store }),
    [applyArrangement, store]
  );
  const server = useUrlSyncedBranchServerState({ remembered, universes });
  const {
    commitCollapsedGroups,
    commitGrouping,
    handleFiltersChange,
    replaceViewParams,
    setPageSize,
  } = server;
  const set = useCallback(
    (field: keyof BranchesRememberedFields, value: unknown) => {
      if (field === "pageSize" && typeof value === "number") {
        setPageSize(value);
        return;
      }
      const parsed = BRANCHES_REMEMBERED_VIEW.fields;
      const nextFilters = parsed.filters.parse(value);
      if (field === "filters" && nextFilters) {
        handleFiltersChange(nextFilters);
        return;
      }
      const nextGrouping = parsed.grouping.parse(value);
      if (field === "grouping" && nextGrouping) {
        commitGrouping(nextGrouping);
      }
      const nextCollapsed = parsed.collapsedGroups.parse(value);
      if (field === "collapsedGroups" && nextCollapsed) {
        commitCollapsedGroups(nextCollapsed);
      }
      replaceViewParams();
    },
    [
      commitCollapsedGroups,
      commitGrouping,
      handleFiltersChange,
      replaceViewParams,
      setPageSize,
    ]
  );
  const value = useMemo(
    () => ({
      collapsedGroups: server.collapsedGroups,
      filters: server.filters,
      grouping: server.grouping,
      pageSize: server.pageSize,
    }),
    [server.collapsedGroups, server.filters, server.grouping, server.pageSize]
  );
  return {
    isReady: view.isViewReady,
    reset: server.resetView,
    set,
    storeWrites,
    value,
  };
}

function collapsed(
  axisOf: TableGroupingState,
  keys: string[]
): TableCollapsedGroups {
  return { [requiredAxisKey(axisOf)]: keys };
}
