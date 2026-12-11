import { SESSION_COST_FILTER_OPTIONS } from "@repo/api/src/agent-session-filters";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { contractProviders } from "@repo/app/shared/remembered-view/testing/contract-providers";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import {
  createMemoryNavigation,
  type MemoryNavigation,
} from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { EMPTY_TABLE_COLLAPSED_GROUPS } from "../../../shared/lib/table-collapsed-groups";
import { TABLE_GROUP_LEVEL_LINK } from "../../../shared/lib/table-group-view-params";
import {
  rosterCoverage,
  rosterMember,
} from "../../../shared/remembered-view/facet-list-field";
import { RememberedUniverseStatus } from "../../../shared/remembered-view/remembered-view-field";
import type { RememberedUniverses } from "../../../shared/remembered-view/remembered-view-policy";
import { sessionsCustomFieldColumnId } from "../../components/sessions/sessions-list-custom-fields";
import { SessionsListSurfaceV2 } from "../../components/sessions/sessions-list-surface-v2";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
} from "../../lib/session-filter-adapter";
import { SessionGroupBy } from "../../lib/session-grouping";
import { SESSIONS_SELECTED_USER_PARAM } from "../../lib/session-url-scope-params";
import { SessionsListReadState } from "../../lib/sessions-list-read-state";
import { SESSIONS_HOST_GROUP_OPTIONS_WITHOUT_PRIORITY } from "../../lib/sessions-list-view-adapter";
import {
  type SessionsRememberedFields,
  SessionsRosterFacet,
} from "../../lib/sessions-remembered-fields";
import { SESSIONS_REMEMBERED_VIEW } from "../../lib/sessions-remembered-view";
import {
  SESSIONS_HARNESS_COLUMN_ID,
  SESSIONS_PRIORITY_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
} from "../../lib/sessions-table-columns";
import { useSessionsHostControlledView } from "../use-sessions-host-controlled-view";
import { useSessionsRememberedView } from "../use-sessions-remembered-view";
import { useSessionsViewState } from "../use-sessions-view-state";

const PERSIST_KEY = "test";
const STORAGE_KEY = `${SESSIONS_REMEMBERED_VIEW.keyPrefix}${PERSIST_KEY}:u:user_test`;
const SESSIONS_PATH = "/acme/sessions";
const DESKTOP_SESSIONS_PATH = "/sessions";
const Providers = contractProviders();
const IDENTITY = { orgId: "org_test", userId: "user_test" };
const BY_STATUS_THEN_HARNESS: TableGroupingState = {
  primary: {
    fieldId: SESSIONS_STATUS_COLUMN_ID,
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
  secondary: {
    fieldId: SESSIONS_HARNESS_COLUMN_ID,
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
};
const BY_STATUS_CUSTOM_THEN_PRIORITY: TableGroupingState = {
  primary: {
    fieldId: SESSIONS_STATUS_COLUMN_ID,
    order: TableGroupOrder.Custom,
    showEmptyGroups: false,
  },
  secondary: {
    fieldId: SESSIONS_PRIORITY_COLUMN_ID,
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
};
const ERRORED: SessionFacetFilters = {
  ...DEFAULT_SESSION_FACET_FILTERS,
  statuses: [SESSION_STATUS.ERROR],
};

afterEach(() => {
  localStorage.clear();
});

function seed(record: Record<string, unknown>): void {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ sortDir: "desc", sortKey: null, ...record })
  );
}

function stored(): Record<string, unknown> {
  return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
}

function renderSessions(
  href: string,
  universes?: RememberedUniverses<SessionsRememberedFields>
): { navigation: MemoryNavigation } & ReturnType<typeof renderView> {
  const navigation = createMemoryNavigation({ initialPath: href });
  return { navigation, ...renderView(navigation, universes) };
}

function renderView(
  navigation: MemoryNavigation,
  universes?: RememberedUniverses<SessionsRememberedFields>
) {
  return renderHook(
    () => {
      const record = useSessionsViewState(PERSIST_KEY);
      return useSessionsRememberedView({
        ownerScope: true,
        store: record.rememberedStore,
        universes,
      });
    },
    { wrapper: routeWrapper(navigation) }
  );
}

function renderHostReset() {
  const navigation = createMemoryNavigation({ initialPath: SESSIONS_PATH });
  return renderHook(
    () => {
      const record = useSessionsViewState(PERSIST_KEY);
      const view = useSessionsRememberedView({
        ownerScope: true,
        store: record.rememberedStore,
      });
      const { resetLocalView } = useSessionsHostControlledView({
        customFields: undefined,
        hostView: {
          dateRange: record.dateRange,
          facets: view.facetFilters,
          groupBy: view.groupBy,
          page: 0,
          scopeUserId: view.scopeUserId,
          search: "",
          secondarySorts: record.secondarySorts,
          sortDir: record.sortDir,
          sortKey: record.sortKey,
          visibleColumns: record.visibleColumns,
        },
        listReadState: SessionsListReadState.Settled,
        memory: view.viewMemory,
        onHostViewChange: ignore,
        total: 0,
      });
      return { ...view, resetLocalView };
    },
    { wrapper: routeWrapper(navigation) }
  );
}

function routeWrapper(navigation: MemoryNavigation) {
  return ({ children }: { children: ReactNode }) => (
    <Providers identity={IDENTITY}>
      <NavigationProvider adapter={navigation.adapter}>
        {children}
      </NavigationProvider>
    </Providers>
  );
}

function ignore() {
  return;
}

describe("useSessionsRememberedView", () => {
  it("shows a two-level grouping link across both levels for the visit and stores neither", () => {
    seed({ groupBy: SessionGroupBy.Harness });
    const { result } = renderSessions(
      `${SESSIONS_PATH}?group=status:asc&group=harness:asc`
    );

    expect(result.current.groupBy).toBe(SessionGroupBy.Status);
    expect(result.current.viewMemory.localView.grouping).toEqual(
      BY_STATUS_THEN_HARNESS
    );
    expect(stored().groupBy).toBe(SessionGroupBy.Harness);
    expect(stored().subGrouping).toBeUndefined();
  });

  it("shows a custom-field grouping link as None plus the sub-grouping and keeps the link", () => {
    seed({ groupBy: SessionGroupBy.Harness });
    const byCustomField: TableGroupingState = {
      ...EMPTY_TABLE_GROUPING,
      primary: {
        fieldId: sessionsCustomFieldColumnId("severity"),
        order: TableGroupOrder.Ascending,
        showEmptyGroups: false,
      },
    };
    const link = new URLSearchParams();
    TABLE_GROUP_LEVEL_LINK.write(
      link,
      byCustomField,
      EMPTY_TABLE_COLLAPSED_GROUPS,
      EMPTY_TABLE_GROUPING
    );
    const href = `${SESSIONS_PATH}?${link}`;
    const { navigation, result } = renderSessions(href);

    expect(result.current.groupBy).toBe(SessionGroupBy.None);
    expect(result.current.viewMemory.localView.grouping).toEqual(byCustomField);
    expect(navigation.getCurrentHref()).toBe(href);
    expect(stored().groupBy).toBe(SessionGroupBy.Harness);
  });

  it("applies a link opened on a kept-alive panel, and the stored view on the next bare visit", () => {
    seed({ facetFilters: ERRORED });
    const { navigation, result } = renderSessions(SESSIONS_PATH);
    expect(result.current.facetFilters).toEqual(ERRORED);

    act(() => navigation.navigate(`${SESSIONS_PATH}?status=active`));
    expect(result.current.facetFilters.statuses).toEqual([
      SESSION_STATUS.ACTIVE,
    ]);

    act(() => navigation.navigate(SESSIONS_PATH));
    expect(result.current.facetFilters).toEqual(ERRORED);
    expect(stored().facetFilters).toEqual(ERRORED);
  });

  it("stops narrowing by an owner or project the org no longer has once its roster loads, keeping storage", () => {
    const facets: SessionFacetFilters = {
      ...DEFAULT_SESSION_FACET_FILTERS,
      projectIds: ["project_kept", "project_gone"],
      repositories: ["acme/web"],
      userIds: ["user_kept", "user_gone"],
    };
    seed({ facetFilters: facets, selectedUserId: "user_gone" });
    const before = localStorage.getItem(STORAGE_KEY);
    const members = new Set([
      rosterCoverage<SessionFacetFilters>(SessionsRosterFacet.Owners),
      rosterMember<SessionFacetFilters>(
        SessionsRosterFacet.Owners,
        "user_kept"
      ),
      rosterCoverage<SessionFacetFilters>(SessionsRosterFacet.Projects),
      rosterMember<SessionFacetFilters>(
        SessionsRosterFacet.Projects,
        "project_kept"
      ),
    ]);
    const universe = (status: RememberedUniverseStatus) => ({
      facetFilters: { members, status },
      selectedUserId: { members, status },
    });

    const pending = renderSessions(
      SESSIONS_PATH,
      universe(RememberedUniverseStatus.Pending)
    );
    expect(pending.result.current.facetFilters).toEqual(facets);
    expect(pending.result.current.scopeUserId).toBe("user_gone");
    pending.unmount();

    const complete = renderSessions(
      SESSIONS_PATH,
      universe(RememberedUniverseStatus.Complete)
    );
    expect(complete.result.current.facetFilters).toEqual({
      ...facets,
      projectIds: ["project_kept"],
      userIds: ["user_kept"],
    });
    expect(complete.result.current.scopeUserId).toBeNull();
    expect(stored().facetFilters).toEqual(
      JSON.parse(before ?? "{}").facetFilters
    );
    expect(stored().selectedUserId).toBe("user_gone");
  });

  it("stores nothing for a write that only re-asserts a link's facets", () => {
    const { result } = renderSessions(`${SESSIONS_PATH}?status=error`);
    act(() => result.current.setFacetFilters(ERRORED));

    expect(result.current.facetFilters).toEqual(ERRORED);
    expect(stored().facetFilters).toBeUndefined();
  });

  it("stores no owner scope once the reader's change strips it", () => {
    seed({ facetFilters: ERRORED, selectedUserId: "user_scope" });
    const { result } = renderSessions(SESSIONS_PATH);
    expect(result.current.scopeUserId).toBe("user_scope");

    act(() =>
      result.current.setFacetFilters(ERRORED, [SESSIONS_SELECTED_USER_PARAM])
    );

    expect(result.current.scopeUserId).toBeNull();
    expect(stored().selectedUserId).toBeNull();
    expect(stored().facetFilters).toEqual(ERRORED);
  });

  it("keeps a two-level grouping when the host reports its primary after the local view", () => {
    const { result } = renderSessions(SESSIONS_PATH);
    act(() => {
      const { localView, setLocalView } = result.current.viewMemory;
      setLocalView({ ...localView, grouping: BY_STATUS_THEN_HARNESS });
      result.current.setGroupBy(SessionGroupBy.Status);
    });

    expect(result.current.viewMemory.localView.grouping).toEqual(
      BY_STATUS_THEN_HARNESS
    );
    expect(stored().subGrouping).toEqual(BY_STATUS_THEN_HARNESS);
    expect(stored().groupBy).toBe(SessionGroupBy.Status);
  });

  it.each([
    [
      "no stored sub-grouping",
      { groupBy: SessionGroupBy.Status, subGrouping: undefined },
    ],
    [
      "a stored sub-grouping on another primary",
      { groupBy: SessionGroupBy.Owner, subGrouping: BY_STATUS_THEN_HARNESS },
    ],
  ])("keeps the stored Group-by through Reset view with %s", (_, record) => {
    seed(record);
    const { result } = renderHostReset();

    act(() => {
      result.current.resetLocalView();
      result.current.resetView();
    });

    expect(result.current.groupBy).toBe(record.groupBy);
    expect(stored().groupBy).toBe(record.groupBy);
    expect(stored().subGrouping).toEqual(record.subGrouping);
  });

  it("stores nothing when the host reports the same hidden columns in another order", () => {
    const stage = sessionsCustomFieldColumnId("stage");
    const owner = sessionsCustomFieldColumnId("owner");
    seed({ hiddenCustomFieldColumnIds: [stage, owner] });
    const { result } = renderSessions(SESSIONS_PATH);
    const before = localStorage.getItem(STORAGE_KEY);

    act(() => {
      const { localView, setLocalView } = result.current.viewMemory;
      setLocalView({
        ...localView,
        hiddenCustomFieldColumnIds: new Set([owner, stage]),
      });
    });

    expect(localStorage.getItem(STORAGE_KEY)).toBe(before);
  });

  it("drops each stored value this build no longer offers and applies the rest", () => {
    const costBucket = SESSION_COST_FILTER_OPTIONS[0].id;
    const customColumn = sessionsCustomFieldColumnId("stage");
    seed({
      facetFilters: {
        ...DEFAULT_SESSION_FACET_FILTERS,
        costBuckets: [costBucket, "cost-retired"],
        statuses: ["waiting", SESSION_STATUS.ERROR],
      },
      groupBy: SessionGroupBy.Status,
      hiddenCustomFieldColumnIds: [SESSIONS_HARNESS_COLUMN_ID, customColumn],
      subGrouping: {
        ...BY_STATUS_THEN_HARNESS,
        secondary: { ...BY_STATUS_THEN_HARNESS.secondary, fieldId: "retired" },
      },
    });

    const { result } = renderSessions(SESSIONS_PATH);

    expect(result.current.facetFilters).toEqual({
      ...DEFAULT_SESSION_FACET_FILTERS,
      costBuckets: [costBucket],
      statuses: [SESSION_STATUS.ERROR],
    });
    expect([
      ...result.current.viewMemory.localView.hiddenCustomFieldColumnIds,
    ]).toEqual([customColumn]);
    expect(result.current.viewMemory.localView.grouping).toEqual({
      ...BY_STATUS_THEN_HARNESS,
      secondary: EMPTY_TABLE_GROUPING.secondary,
    });
  });

  it("ISS-14076 AC-7 keeps a web-saved Status (custom) then Priority link on the Desktop surface whose Group menu lacks Priority, with no rows, writing nothing", () => {
    seed({ groupBy: SessionGroupBy.Harness });
    const href = `${DESKTOP_SESSIONS_PATH}?group=status:custom&group=priority:asc`;
    const { navigation, seen } = renderDesktopSurface(href);

    for (let report = 0; report < 3; report += 1) {
      act(() => {
        const { controlledView } = seen.current();
        controlledView.onChange(controlledView.value);
      });
    }

    expect(seen.current().controlledView.value.grouping).toEqual(
      BY_STATUS_CUSTOM_THEN_PRIORITY
    );
    expect(seen.current().groupBy).toBe(SessionGroupBy.Status);
    expect(navigation.getHistory()).toEqual([href]);
    expect(stored().groupBy).toBe(SessionGroupBy.Harness);
    expect(stored().subGrouping).toBeUndefined();
  });
});

type DesktopSurfaceHost = ReturnType<typeof useSessionsRememberedView> & {
  controlledView: ReturnType<
    typeof useSessionsHostControlledView
  >["controlledView"];
};

function renderDesktopSurface(href: string) {
  const navigation = createMemoryNavigation({ initialPath: href });
  const holder: { host?: DesktopSurfaceHost } = {};
  function DesktopSurface() {
    const record = useSessionsViewState(PERSIST_KEY);
    const view = useSessionsRememberedView({
      ownerScope: false,
      store: record.rememberedStore,
    });
    const { controlledView } = useSessionsHostControlledView({
      customFields: undefined,
      hostView: {
        dateRange: record.dateRange,
        facets: view.facetFilters,
        groupBy: view.groupBy,
        page: 0,
        scopeUserId: view.scopeUserId,
        search: "",
        secondarySorts: record.secondarySorts,
        sortDir: record.sortDir,
        sortKey: record.sortKey,
        visibleColumns: record.visibleColumns,
      },
      listReadState: SessionsListReadState.Loading,
      memory: view.viewMemory,
      onHostViewChange: (next) => view.setGroupBy(next.groupBy),
      total: 0,
    });
    holder.host = { ...view, controlledView };
    return (
      <SessionsListSurfaceV2
        controlledView={controlledView}
        groupLinkMemory={view.viewMemory}
        groupOptions={SESSIONS_HOST_GROUP_OPTIONS_WITHOUT_PRIORITY}
        rows={[]}
        usage={undefined}
      />
    );
  }
  render(
    <AppCoreStoryProviders navigationAdapter={navigation.adapter}>
      <Providers identity={IDENTITY}>
        <DesktopSurface />
      </Providers>
    </AppCoreStoryProviders>
  );
  const seen = {
    current: (): DesktopSurfaceHost => {
      if (!holder.host) {
        throw new Error("Expected the Desktop surface to render");
      }
      return holder.host;
    },
  };
  return { navigation, seen };
}
