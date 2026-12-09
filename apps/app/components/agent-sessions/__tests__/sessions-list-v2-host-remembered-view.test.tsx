import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { useSessionsGroupedView } from "@repo/app/agents/hooks/use-agent-sessions-keyset-groups";
import { useSessionsRememberedView } from "@repo/app/agents/hooks/use-sessions-remembered-view";
import { useSessionsViewState } from "@repo/app/agents/hooks/use-sessions-view-state";
import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import { SessionGroupBy } from "@repo/app/agents/lib/session-grouping";
import { SessionSortDir } from "@repo/app/agents/lib/session-sort-group";
import { SessionsListReadState } from "@repo/app/agents/lib/sessions-list-read-state";
import type { SessionsHostViewState } from "@repo/app/agents/lib/sessions-list-view-adapter";
import {
  SESSIONS_HARNESS_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
} from "@repo/app/agents/lib/sessions-table-columns";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { tableGroupingAxisKey } from "@repo/app/shared/lib/table-collapsed-groups";
import { TABLE_GROUP_PARAM } from "@repo/app/shared/lib/table-group-view-params";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionsListV2Host } from "@/components/agent-sessions/sessions-list-v2-host";

vi.unmock("@repo/navigation/use-navigation");
vi.unmock("@repo/navigation/use-path");
vi.unmock("@repo/navigation/use-search-params-value");

vi.mock("@repo/app/documents/hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: () => ({ data: [], isError: false, isPending: false }),
  useToggleFavoriteArtifact: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
}));

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const STORAGE_KEY = "sessions:saved-view:sessions:web:u:user_test";
const WIDE_CONTAINER_PX = 1440;
const ITEMS: readonly AgentSessionListItem[] = [
  createAgentSessionListItemFixture({
    id: "ses-active",
    name: "agent/active",
    status: SESSION_STATUS.ACTIVE,
  }),
  createAgentSessionListItemFixture({
    id: "ses-inactive",
    name: "agent/inactive",
    status: SESSION_STATUS.INACTIVE,
  }),
];
const ACTIVE_STATUS_PATTERN = new RegExp(
  artifactStatusLabel(sessionStatusView("status-label", SESSION_STATUS.ACTIVE))
);
const INACTIVE_STATUS_PATTERN = new RegExp(
  artifactStatusLabel(
    sessionStatusView("status-label", SESSION_STATUS.INACTIVE)
  )
);
const SESSIONS_PATH = "/org-test/sessions";
const BY_STATUS_AXIS = tableGroupingAxisKey({
  ...EMPTY_TABLE_GROUPING,
  primary: { ...EMPTY_TABLE_GROUPING.primary, fieldId: SessionGroupBy.Status },
});
const BY_OWNER_AXIS = tableGroupingAxisKey({
  ...EMPTY_TABLE_GROUPING,
  primary: { ...EMPTY_TABLE_GROUPING.primary, fieldId: SessionGroupBy.Owner },
});
const BY_STATUS_THEN_HARNESS: TableGroupingState = {
  primary: {
    fieldId: SESSIONS_STATUS_COLUMN_ID,
    order: TableGroupOrder.Custom,
    showEmptyGroups: false,
  },
  secondary: {
    fieldId: SESSIONS_HARNESS_COLUMN_ID,
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
};

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
  localStorage.clear();
});

function RememberingHost() {
  const viewState = useSessionsViewState("sessions:web");
  const { groupBy, resetView, setGroupBy, viewMemory } =
    useSessionsRememberedView({
      ownerScope: true,
      store: viewState.rememberedStore,
    });
  const [, handleGroupedViewChange] = useSessionsGroupedView(
    groupBy,
    viewMemory
  );
  const hostView: SessionsHostViewState = useMemo(
    () => ({
      dateRange: DEFAULT_DATE_RANGE,
      facets: DEFAULT_SESSION_FACET_FILTERS,
      groupBy,
      page: 0,
      scopeUserId: null,
      search: "",
      secondarySorts: [],
      sortDir: SessionSortDir.Asc,
      sortKey: null,
      visibleColumns: new Set([SESSIONS_STATUS_COLUMN_ID]),
    }),
    [groupBy]
  );
  return (
    <SessionsListV2Host
      getSessionHref={(item) => `/acme/sessions/${item.id}`}
      hostView={hostView}
      isListPending={false}
      items={[...ITEMS]}
      listReadState={SessionsListReadState.Settled}
      onGroupedViewChange={handleGroupedViewChange}
      onHostViewChange={(next) => {
        if (next.groupBy !== groupBy) {
          setGroupBy(next.groupBy);
        }
      }}
      onResetView={resetView}
      pageSize={25}
      summaryIsLoading={false}
      total={ITEMS.length}
      usage={undefined}
      viewMemory={viewMemory}
    />
  );
}

function renderHost(href?: string) {
  restoreContainerWidth ??= stubContainerWidthPx(WIDE_CONTAINER_PX);
  const navigation =
    href === undefined
      ? undefined
      : createMemoryNavigation({ initialPath: href }).adapter;
  return render(<RememberingHost />, {
    wrapper: ({ children }) => (
      <AppCoreStoryProviders navigationAdapter={navigation}>
        {children}
      </AppCoreStoryProviders>
    ),
  });
}

function storedRecord(): Record<string, unknown> {
  return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
}

describe("SessionsListV2Host remembered view (ISS-13567)", () => {
  it("keeps a collapsed band collapsed across a remount", async () => {
    const user = userEvent.setup();
    const first = renderHost();
    await user.click(
      screen.getByRole("button", { name: "Status column options" })
    );
    await user.click(await screen.findByRole("menuitem", { name: "Group" }));
    await user.click(groupToggle(ACTIVE_STATUS_PATTERN));
    expect(groupToggle(ACTIVE_STATUS_PATTERN)).toHaveAttribute(
      "aria-expanded",
      "false"
    );
    first.unmount();

    renderHost();

    expect(groupToggle(ACTIVE_STATUS_PATTERN)).toHaveAttribute(
      "aria-expanded",
      "false"
    );
  });

  it("restores the remembered sub-grouping on mount", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        sortKey: null,
        sortDir: SessionSortDir.Asc,
        groupBy: SessionGroupBy.Status,
        subGrouping: BY_STATUS_THEN_HARNESS,
      })
    );

    renderHost();

    expect(screen.getByRole("button", { name: "Groups: 2" })).toBeVisible();
  });
});

describe("SessionsListV2Host link visit (ISS-13567)", () => {
  it("shows a link's bands without overwriting the remembered ones, which the bare route restores", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        sortKey: null,
        sortDir: SessionSortDir.Asc,
        groupBy: SessionGroupBy.Status,
        collapsedGroups: { [`${BY_OWNER_AXIS}`]: ["user-ada"] },
      })
    );
    const shaping = renderHost(SESSIONS_PATH);
    await user.click(groupToggle(ACTIVE_STATUS_PATTERN));
    const remembered = storedRecord();
    expect(remembered.collapsedGroups).toMatchObject({
      [`${BY_OWNER_AXIS}`]: ["user-ada"],
      [`${BY_STATUS_AXIS}`]: [expect.any(String)],
    });
    shaping.unmount();

    const linkVisit = renderHost(
      `${SESSIONS_PATH}?${TABLE_GROUP_PARAM}=${SessionGroupBy.Status}:asc`
    );

    await waitFor(() =>
      expect(groupToggle(ACTIVE_STATUS_PATTERN)).toHaveAttribute(
        "aria-expanded",
        "true"
      )
    );
    expect(storedRecord()).toEqual(remembered);
    linkVisit.unmount();

    renderHost(SESSIONS_PATH);

    await waitFor(() =>
      expect(groupToggle(ACTIVE_STATUS_PATTERN)).toHaveAttribute(
        "aria-expanded",
        "false"
      )
    );
    expect(storedRecord()).toEqual(remembered);
  });

  it("remembers the view on screen once the reader moves a band during a link visit", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        sortKey: null,
        sortDir: SessionSortDir.Asc,
        groupBy: SessionGroupBy.Owner,
        collapsedGroups: { [`${BY_OWNER_AXIS}`]: ["user-ada"] },
      })
    );
    renderHost(
      `${SESSIONS_PATH}?${TABLE_GROUP_PARAM}=${SessionGroupBy.Status}:asc`
    );
    await waitFor(() =>
      expect(groupToggle(ACTIVE_STATUS_PATTERN)).toHaveAttribute(
        "aria-expanded",
        "true"
      )
    );
    expect(storedRecord().groupBy).toBe(SessionGroupBy.Owner);

    await user.click(groupToggle(INACTIVE_STATUS_PATTERN));

    const stored = storedRecord();
    expect(stored.groupBy).toBe(SessionGroupBy.Status);
    expect(stored.collapsedGroups).toMatchObject({
      [`${BY_OWNER_AXIS}`]: ["user-ada"],
      [`${BY_STATUS_AXIS}`]: [expect.any(String)],
    });
  });
});
function groupToggle(name: RegExp): HTMLElement {
  const toggle = screen
    .getAllByRole("button", { name })
    .find((candidate) => candidate.hasAttribute("aria-expanded"));
  if (!toggle) {
    throw new Error(`Expected Session group toggle ${name.source}`);
  }
  return toggle;
}
