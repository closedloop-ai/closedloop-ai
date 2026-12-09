import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import type { NavigationAdapter } from "@repo/navigation/navigation-adapter";
import { Children, isValidElement, type ReactNode } from "react";
import { type Mock, vi } from "vitest";

const {
  enabledFeatureFlagsMock,
  unresolvedFeatureFlagsMock,
  navigationReplaceMock,
  pathnameMock,
  searchParamsMock,
  sessionsTotalMock,
  useAgentSessionsMock,
  useAgentSessionsPageDataMock,
  useAgentSessionUsageMock,
  viewReadyOverrideMock,
} = vi.hoisted<{
  enabledFeatureFlagsMock: Set<string>;
  unresolvedFeatureFlagsMock: Set<string>;
  navigationReplaceMock: Mock;
  pathnameMock: { value: string };
  searchParamsMock: URLSearchParams;
  sessionsTotalMock: { value: number };
  useAgentSessionsMock: Mock;
  useAgentSessionsPageDataMock: Mock;
  useAgentSessionUsageMock: Mock;
  viewReadyOverrideMock: { value: boolean | null };
}>(() => ({
  enabledFeatureFlagsMock: new Set<string>(),
  unresolvedFeatureFlagsMock: new Set<string>(),
  navigationReplaceMock: vi.fn(),
  pathnameMock: { value: "/sessions" },
  searchParamsMock: new URLSearchParams(),
  sessionsTotalMock: { value: 1 },
  useAgentSessionsMock: vi.fn(),
  useAgentSessionsPageDataMock: vi.fn(),
  useAgentSessionUsageMock: vi.fn(),
  viewReadyOverrideMock: { value: null },
}));

vi.mock("@repo/app/agents/hooks/use-agent-sessions", () => ({
  useAgentSessions: useAgentSessionsMock,
  useAgentSessionsPageData: useAgentSessionsPageDataMock,
  useAgentSessionUsage: useAgentSessionUsageMock,
}));

vi.mock(
  "@repo/app/agents/hooks/use-agent-sessions-keyset-groups",
  async (importOriginal) => {
    const actual: Record<string, unknown> = await importOriginal();
    const { walkFromListRead } = await import("./sessions-keyset-walk-mock");
    return {
      ...actual,
      useAgentSessionsKeysetRead: (
        filters: Record<string, unknown>,
        options: { enabled: boolean; limit: number }
      ) => ({
        walk: walkFromListRead(
          useAgentSessionsMock(
            { offset: 0, ...filters, limit: options.limit },
            options
          )
        ),
        sources: null,
      }),
    };
  }
);

vi.mock("@repo/app/agents/hooks/use-has-connected-agent", () => ({
  useHasConnectedAgent: () => ({ data: undefined }),
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (key: string) => enabledFeatureFlagsMock.has(key),
  useFeatureFlagEnabledOptional: (key: string) =>
    enabledFeatureFlagsMock.has(key),
  useFeatureFlagGate: (key: string) => ({
    enabled: enabledFeatureFlagsMock.has(key),
    isReady: !unresolvedFeatureFlagsMock.has(key),
  }),
  useFeatureFlagGateOptional: (key: string) => ({
    enabled: enabledFeatureFlagsMock.has(key),
    isReady: !unresolvedFeatureFlagsMock.has(key),
  }),
}));

vi.mock("@repo/app/agents/hooks/use-sessions-view-state", async (original) => {
  const actual =
    await original<
      typeof import("@repo/app/agents/hooks/use-sessions-view-state")
    >();
  return {
    ...actual,
    useSessionsViewState: (persistKey?: string) => {
      const state = actual.useSessionsViewState(persistKey);
      if (viewReadyOverrideMock.value === null) {
        return state;
      }
      return { ...state, isViewReady: viewReadyOverrideMock.value };
    },
  };
});

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: () => searchParamsMock,
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({
    back: vi.fn(),
    navigate: vi.fn(),
    refresh: vi.fn(),
    replace: navigationReplaceMock,
  }),
}));

vi.mock("@repo/navigation/use-path", () => ({
  usePath: () => pathnameMock.value,
}));

vi.mock("@repo/design-system/components/ui/select", () => {
  function SelectTrigger(_props: {
    "aria-label"?: string;
    children?: ReactNode;
  }) {
    return null;
  }
  function triggerLabel(children: ReactNode): string | undefined {
    for (const child of Children.toArray(children)) {
      if (isValidElement(child) && child.type === SelectTrigger) {
        return (child.props as { "aria-label"?: string })["aria-label"];
      }
    }
    return;
  }
  return {
    Select: ({
      children,
      disabled,
      onValueChange,
      value,
    }: {
      children: ReactNode;
      disabled?: boolean;
      onValueChange: (value: string) => void;
      value: string;
    }) => (
      <select
        aria-label={triggerLabel(children)}
        disabled={disabled}
        onChange={(event) => onValueChange(event.currentTarget.value)}
        value={value}
      >
        {children}
      </select>
    ),
    SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
    SelectItem: ({
      children,
      value,
    }: {
      children: ReactNode;
      value: string;
    }) => <option value={value}>{children}</option>,
    SelectTrigger,
    SelectValue: () => null,
  };
});

vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: ({ children }: { children?: ReactNode }) => (
    <div data-testid="header">{children}</div>
  ),
}));

vi.mock("@repo/app/users/hooks/use-users", async (importOriginal) => ({
  userKeys: (
    await importOriginal<typeof import("@repo/app/users/hooks/use-users")>()
  ).userKeys,
  useCurrentUser: () => ({ data: undefined }),
  useOrganizationUsers: () => ({ data: undefined }),
}));

vi.mock("@repo/app/projects/hooks/use-projects", () => ({
  useProjects: () => ({ data: undefined }),
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

type ViewerScope = "self" | "organization";

const DEFAULT_TOTAL = 1;

export const orgDefaultSessionsPageHookArgs = {
  limit: 25,
  offset: 0,
  statuses: [],
  userIds: [],
  repositories: [],
  userId: undefined,
};

export const selectedUserSessionsPageHookArgs = {
  limit: 25,
  offset: 0,
  userId: "user-123",
};

function isSessionsTableQuery(args: unknown): boolean {
  return (
    typeof args === "object" &&
    args !== null &&
    typeof (args as { offset?: unknown }).offset === "number"
  );
}

export function lastSessionsTableCallOptions():
  | Record<string, unknown>
  | undefined {
  const calls = [
    ...useAgentSessionsMock.mock.calls,
    ...useAgentSessionsPageDataMock.mock.calls,
  ];
  for (let index = calls.length - 1; index >= 0; index--) {
    const call = calls[index];
    if (isSessionsTableQuery(call?.[0])) {
      return call?.[1] as Record<string, unknown> | undefined;
    }
  }
  return undefined;
}

export function lastSessionsTableCallArgs():
  | Record<string, unknown>
  | undefined {
  const calls = [
    ...useAgentSessionsMock.mock.calls,
    ...useAgentSessionsPageDataMock.mock.calls,
  ];
  for (let index = calls.length - 1; index >= 0; index--) {
    const first = calls[index]?.[0];
    if (isSessionsTableQuery(first)) {
      return first as Record<string, unknown>;
    }
  }
  return undefined;
}

export const sessionLinkName = "Shared sessions list extraction";
export const sessionHistoryHeading = "Session History";
export const sessionsPageCount = "Page 1 of 1";
export const sessionsEmptyTitle = "No sessions yet";
export const sessionsEmptyDescription =
  "Sessions appear here once your connected compute targets sync their agent history.";

export {
  navigationReplaceMock,
  useAgentSessionsMock,
  useAgentSessionsPageDataMock,
  useAgentSessionUsageMock,
};

const DEFAULT_USAGE = { totalSessions: 1, totalEstimatedCost: 0 };

function populatedListResponse(viewerScope: ViewerScope | undefined) {
  return {
    items: [createAgentSessionListItemFixture()],
    total: sessionsTotalMock.value,
    ...(viewerScope ? { viewerScope } : {}),
  };
}

function emptyListResponse(viewerScope: ViewerScope | undefined) {
  return { items: [], total: 0, ...(viewerScope ? { viewerScope } : {}) };
}

function pageDataResult(list: ReturnType<typeof populatedListResponse>) {
  return {
    data: { list, usage: DEFAULT_USAGE },
    isLoading: false,
    isLoadingError: false,
  };
}

export function resetSessionsPageTestState(viewerScope: ViewerScope) {
  enabledFeatureFlagsMock.clear();
  unresolvedFeatureFlagsMock.clear();
  viewReadyOverrideMock.value = null;
  navigationReplaceMock.mockReset();
  pathnameMock.value =
    viewerScope === "organization" ? "/acme/sessions" : "/sessions";
  sessionsTotalMock.value = DEFAULT_TOTAL;
  for (const key of [...new Set(searchParamsMock.keys())]) {
    searchParamsMock.delete(key);
  }
  useAgentSessionsMock.mockReset();
  useAgentSessionsMock.mockImplementation((args: unknown) =>
    isSessionsTableQuery(args)
      ? {
          data: populatedListResponse(viewerScope),
          isLoading: false,
        }
      : { data: emptyListResponse(viewerScope), isLoading: false }
  );
  useAgentSessionsPageDataMock.mockReset();
  useAgentSessionsPageDataMock.mockImplementation((args: unknown) =>
    pageDataResult(
      isSessionsTableQuery(args)
        ? populatedListResponse(viewerScope)
        : emptyListResponse(viewerScope)
    )
  );
  useAgentSessionUsageMock.mockReset();
  useAgentSessionUsageMock.mockReturnValue({
    data: DEFAULT_USAGE,
    isLoading: false,
  });
}

export function setSelectedSessionUser(userId: string) {
  searchParamsMock.set("userId", userId);
}

export function setSessionsPageQuery(page: string) {
  searchParamsMock.set("page", page);
}

export function setSessionsFacetQuery(name: string, values: string[]) {
  searchParamsMock.delete(name);
  for (const value of values) {
    searchParamsMock.append(name, value);
  }
}

export function clearSessionsPageQuery() {
  searchParamsMock.delete("page");
}

export function setSessionsTotal(total: number) {
  sessionsTotalMock.value = total;
  useAgentSessionsMock.mockImplementation((args: unknown) =>
    isSessionsTableQuery(args)
      ? {
          data: populatedListResponse(undefined),
          isLoading: false,
        }
      : { data: emptyListResponse(undefined), isLoading: false }
  );
  useAgentSessionsPageDataMock.mockImplementation((args: unknown) =>
    pageDataResult(
      isSessionsTableQuery(args)
        ? populatedListResponse(undefined)
        : emptyListResponse(undefined)
    )
  );
}

export function mockSessionsPageLoadingState() {
  useAgentSessionsMock.mockReturnValue({
    data: undefined,
    isLoading: true,
    isPending: true,
  });
  useAgentSessionsPageDataMock.mockReturnValue({
    data: undefined,
    isLoading: true,
    isPending: true,
    isLoadingError: false,
  });
}

export function mockSessionsPageGatedRead() {
  useAgentSessionsMock.mockReturnValue({
    data: undefined,
    isLoading: false,
    isPending: true,
  });
  useAgentSessionUsageMock.mockReturnValue({
    data: undefined,
    isLoading: false,
    isPending: true,
  });
}

export function mockSessionsPageEmptyState(viewerScope: ViewerScope) {
  useAgentSessionsMock.mockReturnValue({
    data: emptyListResponse(viewerScope),
    isLoading: false,
  });
  useAgentSessionsPageDataMock.mockReturnValue({
    data: { list: emptyListResponse(viewerScope), usage: DEFAULT_USAGE },
    isLoading: false,
    isLoadingError: false,
  });
}

export function mockSessionsPageListErrorState(refetch: () => void): {
  usageRefetch: Mock;
} {
  const usageRefetch = vi.fn().mockResolvedValue(undefined);
  useAgentSessionsMock.mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: true,
    isLoadingError: true,
    refetch,
  });
  useAgentSessionUsageMock.mockReturnValue({
    data: undefined,
    isLoading: false,
    isLoadingError: true,
    refetch: usageRefetch,
  });
  return { usageRefetch };
}

export function enableSessionsPageFeatureFlag(key: string) {
  enabledFeatureFlagsMock.add(key);
}

export function holdSessionsFeatureFlagResolution(key: string) {
  unresolvedFeatureFlagsMock.add(key);
}

export function mockSessionsPageRefetchSpies(
  viewerScope: ViewerScope,
  freshness: SessionsPageQueryFreshness = {}
): {
  listRefetch: Mock;
  usageRefetch: Mock;
} {
  const listRefetch = vi.fn();
  const usageRefetch = vi.fn();
  useAgentSessionsMock.mockImplementation((args: unknown) => ({
    data: isSessionsTableQuery(args)
      ? populatedListResponse(viewerScope)
      : emptyListResponse(viewerScope),
    isError: freshness.listIsError ?? false,
    isLoading: false,
    isStale: freshness.listIsStale ?? false,
    refetch: listRefetch,
  }));
  useAgentSessionUsageMock.mockReturnValue({
    data: DEFAULT_USAGE,
    isError: freshness.usageIsError ?? false,
    isLoading: false,
    isStale: freshness.usageIsStale ?? false,
    refetch: usageRefetch,
  });
  return { listRefetch, usageRefetch };
}

export type SessionsPageQueryFreshness = {
  listIsError?: boolean;
  listIsStale?: boolean;
  usageIsError?: boolean;
  usageIsStale?: boolean;
};

export function holdSessionsViewRestore() {
  viewReadyOverrideMock.value = false;
}

export function sessionsPageNavigationAdapter(): NavigationAdapter {
  const { adapter } = createMemoryNavigation();
  return {
    ...adapter,
    usePathValue: () => pathnameMock.value,
    useSearchParamsSnapshot: () => searchParamsMock,
  };
}
