import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { SessionsBulkFavoriteReport } from "@repo/app/agents/components/sessions/sessions-list-interactions";
import type { SessionsListPagedSource } from "@repo/app/agents/components/sessions/sessions-list-surface-v2-props";
import { agentSessionKeys } from "@repo/app/agents/hooks/agent-session-keys";
import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import { SessionGroupBy } from "@repo/app/agents/lib/session-grouping";
import { SessionsListReadState } from "@repo/app/agents/lib/sessions-list-read-state";
import type { SessionsHostViewState } from "@repo/app/agents/lib/sessions-list-view-adapter";
import { artifactLinkKeys } from "@repo/app/documents/hooks/use-artifact-links";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import {
  EMPTY_TABLE_GROUPING,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionsListV2Host } from "@/components/agent-sessions/sessions-list-v2-host";

type CapturedController = {
  value: {
    customFieldFilters?: ReadonlyMap<string, unknown>;
    grouping: typeof EMPTY_TABLE_GROUPING;
    search?: string;
    sorts?: readonly { fieldId: string; direction: string }[];
  };
  onChange: (next: never) => void;
};

const captured: {
  controller: CapturedController | null;
  hostView: SessionsHostViewState | null;
  onResetView: (() => void) | null;
  pagedSource: SessionsListPagedSource | null;
  tableScrollRef: ((node: HTMLElement | null) => void) | null;
  customFields: unknown;
  favorites: {
    favoriteIds: ReadonlySet<string>;
    onBulkChange?: (
      rows: readonly { id: string }[],
      favorited: boolean
    ) => Promise<SessionsBulkFavoriteReport>;
    onChange: (row: { id: string }, favorited: boolean) => void;
  } | null;
} = {
  controller: null,
  customFields: null,
  favorites: null,
  hostView: null,
  onResetView: null,
  pagedSource: null,
  tableScrollRef: null,
};

const SESSIONS_LIST_KEY = agentSessionKeys.list("cloud", {});

function resolvedLinkKey(artifactId: string): readonly unknown[] {
  return artifactLinkKeys.list({ artifactId, resolved: true });
}

let queryClient = new QueryClient();

const toggleFavoriteMutate = vi.fn();
const toggleFavoriteMutateAsync = vi.fn(
  (_input: { artifactId: string; isFavorite: boolean }): Promise<void> =>
    Promise.resolve()
);

vi.mock(
  "@repo/app/shared/feature-flags/use-feature-flag-enabled",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    useFeatureFlagEnabled: () => false,
  })
);

vi.mock("@repo/app/documents/hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: () => ({
    data: [{ id: "ses-1" }],
    isError: false,
    isPending: false,
  }),
  useToggleFavoriteArtifact: () => ({
    mutate: toggleFavoriteMutate,
    mutateAsync: toggleFavoriteMutateAsync,
  }),
}));

vi.mock("@repo/app/agents/hooks/use-session-owner-name-resolver", () => ({
  useSessionOwnerNameResolver: () => undefined,
}));

vi.mock("@repo/app/agents/hooks/use-session-project-name-resolver", () => ({
  useSessionProjectNameResolver: () => undefined,
}));

vi.mock("@repo/app/agents/hooks/use-sessions-custom-fields-controller", () => ({
  useSessionsCustomFieldsController: () => ({
    fields: [],
    valuesBySessionId: new Map(),
  }),
}));

vi.mock(
  "@repo/app/agents/components/sessions/sessions-list-surface-v2",
  () => ({
    SessionsListSurfaceV2: (props: {
      controlledView: CapturedController;
      customFields?: unknown;
      favorites: typeof captured.favorites;
      onResetView?: () => void;
      pagedSource?: SessionsListPagedSource;
      tableScrollRef?: (node: HTMLElement | null) => void;
    }) => {
      captured.controller = props.controlledView;
      captured.customFields = props.customFields;
      captured.favorites = props.favorites;
      captured.onResetView = props.onResetView ?? null;
      captured.pagedSource = props.pagedSource ?? null;
      captured.tableScrollRef = props.tableScrollRef ?? null;
      return null;
    },
  })
);

const HOST_VIEW: SessionsHostViewState = {
  dateRange: DEFAULT_DATE_RANGE,
  facets: DEFAULT_SESSION_FACET_FILTERS,
  groupBy: SessionGroupBy.None,
  page: 0,
  scopeUserId: null,
  search: "",
  secondarySorts: [],
  sortDir: "asc",
  sortKey: null,
  visibleColumns: new Set(["status"]),
};

const ITEMS: readonly AgentSessionListItem[] = [];

function HostUnderTest({
  pagedSource,
  seed = HOST_VIEW,
  tableScrollRef,
}: {
  pagedSource?: SessionsListPagedSource;
  seed?: SessionsHostViewState;
  tableScrollRef?: (node: HTMLElement | null) => void;
}) {
  const [hostView, setHostView] = useState(seed);
  captured.hostView = hostView;
  return (
    <QueryClientProvider client={queryClient}>
      <SessionsListV2Host
        getSessionHref={(item) => `/org/sessions/${item.id}`}
        hostView={hostView}
        isListPending={false}
        items={ITEMS}
        listReadState={SessionsListReadState.Settled}
        onHostViewChange={setHostView}
        onResetView={() => setHostView(seed)}
        pagedSource={pagedSource}
        pageSize={25}
        summaryIsLoading={false}
        tableScrollRef={tableScrollRef}
        total={0}
        usage={undefined}
      />
    </QueryClientProvider>
  );
}

function reportViewChange(patch: Record<string, unknown>) {
  const controller = captured.controller;
  if (!controller) {
    throw new Error("surface never received a controlled view");
  }
  act(() => {
    controller.onChange({ ...controller.value, ...patch } as never);
  });
}

beforeEach(() => {
  queryClient = new QueryClient();
  queryClient.setQueryData(SESSIONS_LIST_KEY, []);
  for (const artifactId of ["ses-1", "ses-2"]) {
    queryClient.setQueryData(resolvedLinkKey(artifactId), [
      { sourceId: artifactId, targetId: "other" },
    ]);
  }
});

afterEach(() => {
  cleanup();
  captured.controller = null;
  captured.customFields = null;
  captured.hostView = null;
  captured.onResetView = null;
  captured.pagedSource = null;
  captured.tableScrollRef = null;
  captured.favorites = null;
  toggleFavoriteMutate.mockClear();
  toggleFavoriteMutateAsync.mockClear();
  toggleFavoriteMutateAsync.mockImplementation(() => Promise.resolve());
});

describe("SessionsListV2Host view-state round trip", () => {
  it("ISS-14257 AC-7 passes a grouped Status walk and the real scroll ref to the shared surface", () => {
    const scrollRef = vi.fn();
    const source: SessionsListPagedSource = {
      rows: [],
      total: 85,
      hasData: true,
      hasMore: true,
      loadedVersion: 2,
      isLoading: false,
      isFetching: false,
      isFetchingNextPage: false,
      isError: false,
      loadMore: vi.fn(),
      refetch: vi.fn(),
      queryIdentity: [],
      restoreKey: null,
      loadingLabel: "",
      batchColumns: [],
      groups: [
        { key: SESSION_STATUS.INACTIVE, count: 75 },
        { key: SESSION_STATUS.ERROR, count: 10 },
      ],
      groupRequest: { groupBy: SessionListField.Status },
    };
    render(
      <HostUnderTest
        pagedSource={source}
        seed={{ ...HOST_VIEW, groupBy: SessionGroupBy.Status }}
        tableScrollRef={scrollRef}
      />
    );

    expect(captured.controller?.value.grouping.primary.fieldId).toBe(
      SessionGroupBy.Status
    );
    expect(captured.pagedSource).toBe(source);
    expect(captured.tableScrollRef).toBe(scrollRef);
  });

  it("keeps a custom-field filter the page's facets cannot store", () => {
    render(<HostUnderTest />);

    reportViewChange({
      customFieldFilters: new Map([
        ["custom-field:stage", { kind: "options", selectedValues: ["Build"] }],
      ]),
    });

    expect([...(captured.controller?.value.customFieldFilters ?? [])]).toEqual([
      ["custom-field:stage", { kind: "options", selectedValues: ["Build"] }],
    ]);
  });

  it("hands the host's search term down to the surface", () => {
    render(<HostUnderTest seed={{ ...HOST_VIEW, search: "deploy" }} />);

    expect(captured.controller?.value.search).toBe("deploy");
  });

  it("reports a cleared search term back in the host's own vocabulary", () => {
    render(<HostUnderTest seed={{ ...HOST_VIEW, search: "deploy" }} />);

    expect(captured.hostView?.search).toBe("deploy");

    reportViewChange({ search: "" });

    expect(captured.hostView?.search).toBe("");
  });

  it("keeps a sub-group level the page's single groupBy cannot store", () => {
    render(<HostUnderTest />);

    reportViewChange({
      grouping: {
        primary: {
          fieldId: "status",
          order: TableGroupOrder.Custom,
          showEmptyGroups: false,
        },
        secondary: {
          fieldId: "harness",
          order: TableGroupOrder.Ascending,
          showEmptyGroups: false,
        },
      },
    });

    expect(captured.controller?.value.grouping.primary.fieldId).toBe("status");
    expect(captured.controller?.value.grouping.secondary.fieldId).toBe(
      "harness"
    );
  });

  it("carries a second sort rule into the state the PAGE persists", () => {
    render(<HostUnderTest />);

    reportViewChange({
      sortBy: "status",
      sortDir: "asc",
      sorts: [
        { direction: "asc", fieldId: "status" },
        { direction: "desc", fieldId: "cost" },
      ],
    });

    expect(captured.hostView?.secondarySorts).toEqual([
      { direction: "desc", fieldId: "cost" },
    ]);
    expect(captured.controller?.value.sorts).toEqual([
      { direction: "asc", fieldId: "status" },
      { direction: "desc", fieldId: "cost" },
    ]);
  });

  it("drops a stale sub-group when the page changes the primary dimension", () => {
    render(<HostUnderTest />);
    reportViewChange({
      grouping: {
        primary: {
          fieldId: "status",
          order: TableGroupOrder.Custom,
          showEmptyGroups: false,
        },
        secondary: {
          fieldId: "harness",
          order: TableGroupOrder.Ascending,
          showEmptyGroups: false,
        },
      },
    });

    reportViewChange({ grouping: EMPTY_TABLE_GROUPING });

    expect(captured.controller?.value.grouping.primary.fieldId).toBeNull();
    expect(captured.controller?.value.grouping.secondary.fieldId).toBeNull();
  });

  it("keeps a host-local sub-group through a reset", () => {
    render(<HostUnderTest />);
    reportViewChange({
      grouping: {
        primary: EMPTY_TABLE_GROUPING.primary,
        secondary: {
          fieldId: "harness",
          order: TableGroupOrder.Ascending,
          showEmptyGroups: false,
        },
      },
    });
    expect(captured.controller?.value.grouping.secondary.fieldId).toBe(
      "harness"
    );

    act(() => captured.onResetView?.());

    expect(captured.controller?.value.grouping.secondary.fieldId).toBe(
      "harness"
    );
    expect(captured.hostView?.groupBy).toBe(SessionGroupBy.None);
  });
});

describe("SessionsListV2Host favorites seam", () => {
  it("hands the surface the batched artifact favorites", () => {
    render(<HostUnderTest />);

    expect(captured.favorites?.favoriteIds.has("ses-1")).toBe(true);
  });

  it("toggles a row against its CURRENT favorite state", () => {
    render(<HostUnderTest />);

    captured.favorites?.onChange({ id: "ses-2" }, true);

    expect(toggleFavoriteMutate).toHaveBeenCalledWith({
      artifactId: "ses-2",
      isFavorite: false,
    });
  });

  it("reports which rows landed when one of a bulk change fails", async () => {
    render(<HostUnderTest />);
    toggleFavoriteMutateAsync.mockImplementation(
      ({ artifactId }: { artifactId: string }) =>
        artifactId === "ses-2"
          ? Promise.reject(new Error("offline"))
          : Promise.resolve()
    );

    const outcome = await captured.favorites?.onBulkChange?.(
      [{ id: "ses-1" }, { id: "ses-2" }, { id: "ses-3" }],
      true
    );

    expect(outcome).toEqual({
      failedIds: ["ses-2"],
      succeededIds: ["ses-1", "ses-3"],
    });
    expect(toggleFavoriteMutateAsync).toHaveBeenCalledTimes(3);
    expect(isInvalidated(SESSIONS_LIST_KEY)).toBe(true);
    expect(isInvalidated(resolvedLinkKey("ses-1"))).toBe(true);
    expect(isInvalidated(resolvedLinkKey("ses-2"))).toBe(false);
  });

  it("refreshes nothing when no row in a bulk favorite change landed", async () => {
    render(<HostUnderTest />);
    toggleFavoriteMutateAsync.mockImplementation(() =>
      Promise.reject(new Error("offline"))
    );

    const outcome = await captured.favorites?.onBulkChange?.(
      [{ id: "ses-1" }, { id: "ses-2" }],
      true
    );

    expect(outcome).toEqual({
      failedIds: ["ses-1", "ses-2"],
      succeededIds: [],
    });
    expect(isInvalidated(SESSIONS_LIST_KEY)).toBe(false);
  });
});

function isInvalidated(queryKey: readonly unknown[]): boolean {
  return queryClient.getQueryState(queryKey)?.isInvalidated === true;
}

describe("SessionsListV2Host custom-fields seam", () => {
  it("hands the Sessions custom-fields controller to the surface", () => {
    render(<HostUnderTest />);

    expect(captured.customFields).toMatchObject({ fields: [] });
    expect(
      (captured.customFields as { valuesBySessionId: unknown })
        .valuesBySessionId
    ).toBeInstanceOf(Map);
  });
});
