import {
  BRANCH_METRIC_DICTIONARY,
  BranchMetricAvailability,
  BranchMetricId,
  type BranchMetricResult,
} from "@repo/api/src/types/branch-metrics";
import {
  CANONICAL_METRIC_LABEL,
  CanonicalMetric,
} from "@repo/api/src/types/canonical-metric-vocabulary";
import { BRANCHES_HEADLINE_CARD_LABEL } from "@repo/app/branches/lib/branches-summary-card-ids";
import {
  ATTRIBUTED_SESSION_COST_LABEL,
  ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
} from "@repo/app/shared/lib/session-cost-labels";
import { A11yTheme } from "@repo/app/test/a11y/contrast";
import { waitFor } from "@testing-library/react";
import React, { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BranchesPage from "../page";
import {
  cardText,
  makeAnalytics,
  makeBranchRow,
  makeCanonicalMetrics,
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
const _REFRESH_BUTTON_NAME_PATTERN = /refresh/i;
const _ALICE_OWNER_PATTERN = /alice/i;
const _HIDDEN_TEXT_PATTERN = /hidden/;
const _SUMMARY_METRICS_ERROR_PATTERN = /couldn't load the summary metrics/i;
const _COHORT_CLAIM_PATTERN =
  /Updating Branches for|Couldn't update Branches for/i;
const _RETRY_BUTTON_NAME_PATTERN = /retry/i;
const _FIXED_SUMMARY_COLUMN_TIER_PATTERN = /(?:^|\s)\w+:grid-cols-\d/;
const _PINNED_SUMMARY_CARD_SIZE_PATTERN = /(?:min-w|basis)-\[1[12]rem\]/;
const _SUMMARY_DERIVED_TRACKS_CLASS =
  "md:grid-cols-[repeat(auto-fit,minmax(var(--summary-card-min),1fr))]";
const _RETIRED_BRANCHES_HIDE_CRUFT_FLAG = "branches-hide-cruft";
const _A11Y_THEMES = [A11yTheme.Light, A11yTheme.Dark] as const;

const _FROZEN_NOW = new Date("2026-07-05T12:00:00.000Z");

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

describe("BranchesPage canonical cost row (ISS-9957)", () => {
  const PUSHED_LOC_PER_DOLLAR =
    CANONICAL_METRIC_LABEL[CanonicalMetric.PushedLocPerDollar];
  const CANONICAL_ROW = [
    BRANCHES_HEADLINE_CARD_LABEL,
    // ISS-14615 and ISS-14621.
    ATTRIBUTED_SESSION_COST_LABEL,
    ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
    "Median PR size",
    "Total LOC pushed",
    "Merge rate",
    PUSHED_LOC_PER_DOLLAR,
  ];
  const COMPLETE_RATIO: BranchMetricResult<number> = {
    state: BranchMetricAvailability.Complete,
    value: 4,
  };
  const UNAVAILABLE_RATIO: BranchMetricResult<number> = {
    state: BranchMetricAvailability.Unavailable,
    value: null,
  };
  const PUSHED_LINES: BranchMetricResult<number> = {
    state: BranchMetricAvailability.Complete,
    value: 1000,
  };

  function analyticsWithPushedLoc(ratio: BranchMetricResult<number>) {
    return {
      ...makeAnalytics(),
      canonicalMetrics: {
        ...makeCanonicalMetrics(),
        totalLocPushed: { current: PUSHED_LINES },
        pushedLocPerDollar: { current: ratio },
      },
    };
  }

  function renderedCardLabels(): (string | null)[] {
    return Array.from(
      document.querySelectorAll("[data-slot='card-description']")
    ).map(
      (node) =>
        (node.querySelector("[data-slot='metric-card-label-text']") ?? node)
          .textContent
    );
  }

  beforeEach(() => {
    vi.useRealTimers();
    headerMock.mockImplementation(renderHeaderMock);
    apiPostMock.mockResolvedValue({});
    searchParamsMock.mockReturnValue(new URLSearchParams());
    featureFlagEnabledMock.mockReturnValue(false);
  });

  afterEach(() => vi.clearAllMocks());

  it("renders the canonical row and no AI spend card anywhere in the tree", async () => {
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({
        list: makeListResponse([makeBranchRow()], { "session-1": 250 }),
        analytics: analyticsWithPushedLoc(COMPLETE_RATIO),
      })
    );

    render(<BranchesPage />);

    await waitFor(() => expect(renderedCardLabels()).toEqual(CANONICAL_ROW));
    expect(cardText("Total LOC pushed")).toContain("1,000");
    expect(cardText(PUSHED_LOC_PER_DOLLAR)).toContain("4");
    expect(document.body.textContent).not.toContain(
      BRANCH_METRIC_DICTIONARY[BranchMetricId.AiSpend].label
    );
  });

  it("keeps the ratio card on screen when its value is absent", async () => {
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({
        list: makeListResponse([makeBranchRow()], { "session-1": 250 }),
        analytics: analyticsWithPushedLoc(UNAVAILABLE_RATIO),
      })
    );

    render(<BranchesPage />);

    await waitFor(() => expect(renderedCardLabels()).toEqual(CANONICAL_ROW));
    expect(cardText(PUSHED_LOC_PER_DOLLAR)).toContain("No data");
  });
});
