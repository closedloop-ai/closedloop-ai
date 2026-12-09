import { BranchStatus } from "@repo/api/src/types/branch";
import {
  BranchIdentityAvailability,
  BranchPersonProvider,
} from "@repo/api/src/types/branch-identity";
import { BRANCHES_COHORT_TRANSPARENCY_FLAG_KEY } from "@repo/api/src/types/branches-cohort-transparency-flag";
import { BRANCHES_LIST_LOADING_LABEL } from "@repo/app/branches/lib/branches-list-loading-labels";
import { MY_TASKS_RECENCY_SHOW_ALL_LABEL } from "@repo/app/my-tasks/lib/my-tasks-recency-window";
import { SUMMARY_CARD_STRETCH_CLASS } from "@repo/app/shared/components/summary-card-row";
import {
  ArtifactFlag,
  SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import { expectCriticalAxeClean } from "@repo/app/test/a11y/axe";
import {
  A11yTheme,
  expectElementContrast,
  themeBackground,
} from "@repo/app/test/a11y/contrast";
import { A11yThemeRoot } from "@repo/app/test/a11y/react";
import { fireEvent, screen } from "@testing-library/react";
import React, { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BranchesPage from "../page";
import {
  headlineCardLabel,
  makeBranchRow,
  makeCompleteSummaryAnalytics,
  makeListResponse,
  pageDataResult,
  renderBranchesPage as render,
  renderHeaderMock,
} from "./branches-page-fixtures";

const {
  apiPostMock,
  headerMock,
  navigationReplaceMock,
  searchParamsMock,
  useBranchesPageDataMock,
} = vi.hoisted(() => ({
  apiPostMock: vi.fn(),
  headerMock: vi.fn(),
  navigationReplaceMock: vi.fn(),
  searchParamsMock: vi.fn(),
  useBranchesPageDataMock: vi.fn(),
}));

const { invalidateQueriesMock } = vi.hoisted(() => ({
  invalidateQueriesMock: vi.fn(),
}));
const { featureFlagEnabledMock } = vi.hoisted(() => ({
  featureFlagEnabledMock: vi.fn<(flag: string) => boolean>(() => false),
}));
const REFRESH_BUTTON_NAME_PATTERN = /refresh/i;
const HIDDEN_TEXT_PATTERN = /hidden/;
const SUMMARY_METRICS_ERROR_PATTERN = /couldn't load the summary metrics/i;
const COHORT_CLAIM_PATTERN =
  /Updating Branches for|Couldn't update Branches for/i;
const RETRY_BUTTON_NAME_PATTERN = /retry/i;
const FIXED_SUMMARY_COLUMN_TIER_PATTERN = /(?:^|\s)\w+:grid-cols-\d/;
const PINNED_SUMMARY_CARD_SIZE_PATTERN = /(?:min-w|basis)-\[1[12]rem\]/;

const SUMMARY_WRAPPING_GRID_PATTERN = /(?:^|\s)grid(?:$|\s)/;

const RETIRED_BRANCHES_HIDE_CRUFT_FLAG = "branches-hide-cruft";
const A11Y_THEMES = [A11yTheme.Light, A11yTheme.Dark] as const;

const FROZEN_NOW = new Date("2026-07-05T12:00:00.000Z");

vi.mock("@repo/app/branches/hooks/use-update-branch-priority", () => ({
  useUpdateBranchPriority: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@repo/app/branches/hooks/use-branches", () => ({
  branchesKeys: {
    all: ["branches"],
    analyticsRoot: () => ["branches", "analytics"],
  },
  useBranchesPageData: useBranchesPageDataMock,
}));

vi.mock("@repo/app/branches/hooks/use-branches-server-groups", () => ({
  useBranchesServerGroups: () => ({
    isPending: false,
    serverGroups: undefined,
  }),
}));

vi.mock("@repo/navigation/link", () => ({
  Link: ({ children, href, ...props }: { children: ReactNode; href: string }) =>
    React.createElement("a", { href, ...props }, children),
}));

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: searchParamsMock,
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
  usePath: () => "/acme/branches",
}));

vi.mock("@repo/navigation/provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/navigation/provider")>()),
  useNavigationAdapterOptional: () => ({
    usePathValue: () => "/acme/branches",
    useSearchParamsSnapshot: () => searchParamsMock(),
  }),
}));

vi.mock("@repo/app/shared/api/use-api-client", () => {
  const client = { post: apiPostMock };
  return { useApiClient: () => client };
});

vi.mock("@repo/app/github/hooks/use-github-integration", () => ({
  githubKeys: { all: ["github"], backfill: () => ["github", "backfill"] },

  useGitHubIntegrationStatus: () => ({ data: undefined, isPending: false }),
}));

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>();

  const queryClient = {
    invalidateQueries: invalidateQueriesMock,
  };
  return {
    ...actual,
    useQueryClient: () => queryClient,

    useQuery: () => ({ data: undefined, dataUpdatedAt: 0 }),
  };
});

vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: headerMock,
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagGateOptional: (flag: string) => ({
    enabled: featureFlagEnabledMock(flag),
    isReady: true,
  }),
  useFeatureFlagEnabled: (flag: string) => featureFlagEnabledMock(flag),
  useFeatureFlagGate: (flag: string) => ({
    enabled: featureFlagEnabledMock(flag),
    isReady: true,
  }),

  useFeatureFlagEnabledOptional: (flag: string) => featureFlagEnabledMock(flag),
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

describe("BranchesPage", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(FROZEN_NOW);
    headerMock.mockReset();
    apiPostMock.mockReset();
    searchParamsMock.mockReset();
    useBranchesPageDataMock.mockReset();
    featureFlagEnabledMock.mockReset();
    featureFlagEnabledMock.mockReturnValue(false);
    headerMock.mockImplementation(renderHeaderMock);
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({ list: makeListResponse([makeBranchRow()]) })
    );
    apiPostMock.mockResolvedValue({});
    searchParamsMock.mockReturnValue(new URLSearchParams());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not announce a cohort notice during initial loading or failure", () => {
    featureFlagEnabledMock.mockImplementation(
      (flag: string) => flag === BRANCHES_COHORT_TRANSPARENCY_FLAG_KEY
    );
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({ isPending: true })
    );
    const pending = render(<BranchesPage />);
    expect(screen.queryByText(COHORT_CLAIM_PATTERN)).not.toBeInTheDocument();
    pending.unmount();

    useBranchesPageDataMock.mockReturnValue(pageDataResult({ isError: true }));
    render(<BranchesPage />);
    expect(screen.queryByText(COHORT_CLAIM_PATTERN)).not.toBeInTheDocument();
  });

  it("names the browser tab after this surface, behind the flag", () => {
    const previousTitle = document.title;
    document.title = "Closedloop.ai";
    try {
      const flaggedOff = render(<BranchesPage />);
      expect(document.title).toBe("Closedloop.ai");
      flaggedOff.unmount();

      featureFlagEnabledMock.mockImplementation(
        (flag: string) => flag === SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY
      );
      render(<BranchesPage />);
      expect(document.title).toBe("Branches | Closedloop.ai");
    } finally {
      document.title = previousTitle;
    }
  });

  it("renders HTTP-backed rows through the shared adapter and links to detail", () => {
    render(<BranchesPage />);

    expect(screen.getByTestId("header")).toBeInTheDocument();
    expect(
      screen.getByText("feature/web-branches").closest("a")
    ).toHaveAttribute("href", "/acme/branches/branch-1");

    expect(screen.getAllByText("app")).toHaveLength(2);
    expect(
      screen.getByText("#123").closest('[data-slot="chip"]')
    ).toHaveTextContent("app#123");
    expect(headlineCardLabel()).toBeInTheDocument();
    expect(useBranchesPageDataMock).toHaveBeenCalledWith(
      expect.objectContaining({ startDate: expect.any(String) }),
      expect.objectContaining({ enabled: true }),
      { cacheScope: "org:acme" }
    );
  });

  it("leaves Branches freshness to the shared query defaults, as Sessions does (ISS-10626)", () => {
    render(<BranchesPage />);

    const options = useBranchesPageDataMock.mock.calls.at(-1)?.[1];
    expect(options).toHaveProperty("placeholderData");
    expect(options).not.toHaveProperty("staleTime");
    expect(options).not.toHaveProperty("refetchOnWindowFocus");
  });

  it("renders its content with the branches feature flag OFF (FEA-4155)", () => {
    featureFlagEnabledMock.mockReturnValue(false);
    render(<BranchesPage />);

    expect(
      screen.getByText("feature/web-branches").closest("a")
    ).toHaveAttribute("href", "/acme/branches/branch-1");
    expect(headlineCardLabel()).toBeInTheDocument();
    expect(featureFlagEnabledMock).not.toHaveBeenCalledWith(
      ArtifactFlag.Branches
    );
  });

  it("renders the approved List directly when every UI flag is off", () => {
    featureFlagEnabledMock.mockReturnValue(false);
    render(<BranchesPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Branches" })
    ).toHaveClass("sr-only");
    expect(
      screen.queryByRole("button", { name: REFRESH_BUTTON_NAME_PATTERN })
    ).not.toBeInTheDocument();
    expect(
      screen
        .getAllByRole("columnheader")
        .map((header) => header.textContent?.trim())
    ).toEqual([
      "Name",
      "Owner",

      "Priority",
      "Collaborators",
      "Linked sessions",
      "Changes",
      "Status",
      "Pull request",
      "Last active",
      "Repository",
      "Tags",
      "Project",
      "Comments",
    ]);
  });

  it("keeps visible rows while summary retry reruns only the analytics read", () => {
    const refetchAnalyticsMock = vi.fn().mockResolvedValue(undefined);
    useBranchesPageDataMock.mockReturnValue({
      ...pageDataResult({
        list: makeListResponse([makeBranchRow()]),
        analyticsError: true,
      }),
      refetch: vi.fn(),
      refetchAnalytics: refetchAnalyticsMock,
      analyticsPending: false,
      analyticsError: true,
      analyticsQuery: {
        data: undefined,
        isPending: false,
        isError: true,
      },
      isSuccess: true,
    });

    render(<BranchesPage />);

    expect(screen.getByText("feature/web-branches")).toBeInTheDocument();

    expect(screen.getAllByText("Unavailable").length).toBeGreaterThan(0);

    expect(screen.getByText(SUMMARY_METRICS_ERROR_PATTERN)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: RETRY_BUTTON_NAME_PATTERN })
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: RETRY_BUTTON_NAME_PATTERN })
    );
    expect(refetchAnalyticsMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText("feature/web-branches")).toBeInTheDocument();
  });

  it("seeds facet filters from the list URL on mount (detail→back restore)", () => {
    searchParamsMock.mockReturnValue(
      new URLSearchParams("owner=github%3Agrace")
    );
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({
        list: makeListResponse([
          makeBranchRow({ id: "ada", branchName: "feature/by-ada" }),
          makeBranchRow({
            id: "grace",
            branchName: "feature/by-grace",
            owner: "Grace",
            ownerIdentity: {
              availability: BranchIdentityAvailability.Complete,
              person: {
                provider: BranchPersonProvider.GitHub,
                id: "grace",
                displayName: "Grace",
              },
            },
            prNumber: 124,
            prUrl: "https://github.com/acme/app/pull/124",
          }),
        ]),
      })
    );

    render(<BranchesPage />);

    expect(useBranchesPageDataMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ owners: ["github:grace"] }),
      expect.anything(),
      expect.anything()
    );
  });

  it("FEA-4004: always shows merged + session-less agent branches with no hidden reveal", () => {
    featureFlagEnabledMock.mockImplementation(
      (flag: string) =>
        flag === ArtifactFlag.Branches ||
        flag === RETIRED_BRANCHES_HIDE_CRUFT_FLAG
    );
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({
        list: makeListResponse([
          makeBranchRow({ id: "human", branchName: "feature/human-work" }),
          makeBranchRow({
            id: "merged",
            branchName: "feature/landed",
            status: BranchStatus.Merged,
          }),
          makeBranchRow({
            id: "agent",
            branchName: "worktree-agent-abc123",
            sessionIds: [],
          }),
        ]),
      })
    );

    render(<BranchesPage />);

    expect(screen.getByText("feature/human-work")).toBeInTheDocument();
    expect(screen.getByText("feature/landed")).toBeInTheDocument();
    expect(screen.getByText("worktree-agent-abc123")).toBeInTheDocument();
    expect(screen.queryByText(HIDDEN_TEXT_PATTERN)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Show" })
    ).not.toBeInTheDocument();
  });

  it("derives the summary grid from the shared per-card minimum", () => {
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({
        list: makeListResponse([makeBranchRow()]),
        analytics: makeCompleteSummaryAnalytics(),
      })
    );
    const { container } = render(<BranchesPage />);
    const grid = [...container.querySelectorAll<HTMLElement>("div")].find(
      (node) => node.style.getPropertyValue("--summary-card-min") !== ""
    );

    expect(grid).not.toBeUndefined();

    expect(grid).toHaveClass("flex", "gap-4");
    expect(grid?.className).not.toMatch(SUMMARY_WRAPPING_GRID_PATTERN);
    expect(grid?.style.getPropertyValue("--summary-card-min")).toBe("192px");
    expect(grid?.className).not.toMatch(FIXED_SUMMARY_COLUMN_TIER_PATTERN);
    const cards = [...(grid?.querySelectorAll('[data-slot="card"]') ?? [])];

    // four-card row is gone, so there is no reader who sees four. ISS-14615
    // adds the attributed session cost and its per-artifact ratio: seven.
    expect(cards).toHaveLength(7);
    for (const card of cards) {
      expect(card).toHaveClass(...SUMMARY_CARD_STRETCH_CLASS.split(" "));
      expect(card.className).not.toMatch(PINNED_SUMMARY_CARD_SIZE_PATTERN);
    }
  });

  it("bounds pagination inside a horizontal overflow owner", () => {
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({
        list: makeListResponse(
          Array.from({ length: 30 }, (_value, index) =>
            makeBranchRow({
              id: `branch-${index}`,
              branchName: `feature/web-branches-${index}`,
            })
          )
        ),
      })
    );

    render(<BranchesPage />);

    const pagination = screen.getByRole("navigation", { name: "pagination" });
    const scrollOwner = screen.getByRole("region", { name: "Branches" });
    expect(scrollOwner).toHaveAttribute("tabindex", "0");
    expect(scrollOwner).toHaveClass("overflow-auto");

    expect(pagination).toHaveClass("min-w-0", "sm:w-auto", "sm:grow");
    expect(pagination).not.toHaveClass("min-w-max");
    expect(pagination.parentElement).toHaveClass("overflow-x-auto");
  });

  it("keeps loading, error, empty, and filtered-empty states distinct", () => {
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({ isFetching: true, isPending: true })
    );
    const { rerender } = render(<BranchesPage />);

    expect(screen.getByText(BRANCHES_LIST_LOADING_LABEL)).toBeInTheDocument();

    useBranchesPageDataMock.mockReturnValue(pageDataResult({ isError: true }));
    rerender(<BranchesPage />);

    expect(screen.getByText("Couldn't load branches")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();

    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({ list: makeListResponse([]) })
    );
    rerender(<BranchesPage />);
    expect(screen.getByText("No matching branches")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: MY_TASKS_RECENCY_SHOW_ALL_LABEL })
    ).toBeInTheDocument();
  });

  it("shows the genuine 'No branches yet' onboarding copy only once the window is widened to all-time", () => {
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({ list: makeListResponse([]) })
    );
    render(<BranchesPage />);

    expect(screen.getByText("No matching branches")).toBeInTheDocument();
    expect(screen.queryByText("No branches yet")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: MY_TASKS_RECENCY_SHOW_ALL_LABEL })
    );

    expect(screen.getByText("No branches yet")).toBeInTheDocument();
    expect(screen.queryByText("No matching branches")).not.toBeInTheDocument();
  });

  it.each([A11yTheme.Light, A11yTheme.Dark])(
    "keeps branches route critical a11y and contrast clean in %s theme",
    async (theme) => {
      const { container } = render(
        <A11yThemeRoot theme={theme}>
          <BranchesPage />
        </A11yThemeRoot>
      );

      await expectCriticalAxeClean(container);
      expectElementContrast(headlineCardLabel(), {
        background: themeBackground(theme),
        label: `branches populated row ${theme}`,
      });
    }
  );

  it.each([
    [
      "loading",
      () =>
        useBranchesPageDataMock.mockReturnValue(
          pageDataResult({ isFetching: true, isPending: true })
        ),
      () => screen.getByText(BRANCHES_LIST_LOADING_LABEL),
    ],
    [
      "error",
      () =>
        useBranchesPageDataMock.mockReturnValue(
          pageDataResult({ isError: true })
        ),
      () => screen.getByText("Couldn't load branches"),
    ],
    [
      "empty",
      () =>
        useBranchesPageDataMock.mockReturnValue(
          pageDataResult({ list: makeListResponse([]) })
        ),
      () => screen.getByText("No matching branches"),
    ],
    [
      "filtered-empty",
      () => {
        searchParamsMock.mockReturnValue(new URLSearchParams("owner=nobody"));
        useBranchesPageDataMock.mockReturnValue(
          pageDataResult({ list: makeListResponse([]) })
        );
      },
      () => screen.getByText("No matching branches"),
    ],
    ["populated", () => undefined, headlineCardLabel],
  ])(
    "keeps branches %s state a11y and contrast clean",
    async (state, setup, findTarget) => {
      for (const theme of A11Y_THEMES) {
        setup();

        const { container, unmount } = render(
          <A11yThemeRoot theme={theme}>
            <BranchesPage />
          </A11yThemeRoot>
        );

        const target = findTarget();
        await expectCriticalAxeClean(container);
        expectElementContrast(target, {
          background: themeBackground(theme),
          label: `branches ${state} ${theme}`,
        });
        unmount();
      }
    }
  );
});
