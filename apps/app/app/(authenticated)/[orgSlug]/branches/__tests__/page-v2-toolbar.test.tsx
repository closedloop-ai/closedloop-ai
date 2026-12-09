import { expandedToolbar } from "@repo/app/agents/components/sessions/__tests__/sessions-toolbar-mount-harness";
import {
  BRANCH_PRIORITY_COLUMN_ID,
  branchColumnLabel,
} from "@repo/app/branches/lib/branch-column-view-model";
import { stubResponsiveNarrowViewport } from "@repo/app/test/mocks/responsive-narrow-viewport";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BranchesPage from "../page";
import {
  makeBranchRow,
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
vi.mock("@datadog/browser-rum", () => ({
  datadogRum: { setViewContextProperty: vi.fn() },
}));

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
  const queryClient = { invalidateQueries: invalidateQueriesMock };
  return {
    ...actual,
    useQuery: () => ({ data: undefined, dataUpdatedAt: 0 }),
    useQueryClient: () => queryClient,
  };
});

vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: headerMock,
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagGateOptional: () => ({ enabled: false, isReady: true }),
  useFeatureFlagEnabled: () => false,
  useFeatureFlagEnabledOptional: () => false,
  useFeatureFlagGate: () => ({ enabled: false, isReady: true }),
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;

beforeEach(() => {
  headerMock.mockReset();
  headerMock.mockImplementation(renderHeaderMock);
  apiPostMock.mockReset();
  apiPostMock.mockResolvedValue({});
  searchParamsMock.mockReset();
  searchParamsMock.mockReturnValue(new URLSearchParams());
  navigationReplaceMock.mockReset();
  invalidateQueriesMock.mockReset();
  useBranchesPageDataMock.mockReset();
  useBranchesPageDataMock.mockReturnValue(
    pageDataResult({ list: makeListResponse([makeBranchRow()]) })
  );
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
  restoreWidth?.();
  restoreWidth = undefined;
});

describe("PRD-721 AC-5 web Branches toolbar wiring (ISS-9225)", () => {
  it("offers wide Options without duplicate toolbar Sort", async () => {
    render(<BranchesPage />);

    await waitFor(() => expect(repositoryHeader()).toBeInTheDocument());
    const toolbar = expandedToolbar();
    expect(toolbar.getByRole("button", { name: OPTIONS })).toBeTruthy();
    expect(toolbar.queryByRole("button", { name: VIEW })).toBeNull();
    expect(toolbar.queryByRole("button", { name: RE_SORTED_BY })).toBeNull();
    expect(toolbar.getAllByRole("button", { name: "Sort" })).toHaveLength(1);
  });

  it("offers compact View and Sort at the released narrow viewport", async () => {
    const user = userEvent.setup();
    restoreWidth = stubResponsiveNarrowViewport(true).restore;
    render(<BranchesPage />);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: VIEW })).toBeInTheDocument()
    );
    expect(screen.getByRole("grid")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: OPTIONS })).toBeNull();
    await user.click(screen.getByRole("button", { name: VIEW }));
    expect(await screen.findByText("Sorting", { exact: true })).toBeVisible();
  });

  it("hides a real column from the page's table and restores it with Reset view", async () => {
    const user = userEvent.setup();
    render(<BranchesPage />);

    await waitFor(() => expect(repositoryHeader()).toBeInTheDocument());

    await user.click(optionsTrigger());
    await user.click(await screen.findByRole("menuitem", REPOSITORY));

    await user.keyboard("{Escape}");
    await waitFor(() => expect(repositoryHeader()).toBeNull());

    await user.click(optionsTrigger());
    await user.click(await screen.findByRole("menuitem", RESET_VIEW));
    await waitFor(() => expect(repositoryHeader()).toBeInTheDocument());
  });

  it("offers the Priority column", async () => {
    const user = userEvent.setup();
    render(<BranchesPage />);

    await waitFor(() => expect(repositoryHeader()).toBeInTheDocument());
    expect(
      document.body.querySelector(PRIORITY_HEADER_SELECTOR)
    ).not.toBeNull();
    await user.click(optionsTrigger());
    expect(
      await screen.findByRole("menuitem", { name: PRIORITY_LABEL })
    ).toBeInTheDocument();
  });

  it("keeps the list region reachable as the region named 'Branches'", async () => {
    render(<BranchesPage />);

    await waitFor(() => expect(repositoryHeader()).toBeInTheDocument());
    expect(
      screen
        .getByRole("region", { name: BRANCHES_REGION })
        .querySelector(REPOSITORY_HEADER_SELECTOR)
    ).not.toBeNull();
  });
});

function optionsTrigger(): HTMLElement {
  const trigger = screen.getAllByRole("button", { name: OPTIONS })[0];
  if (!trigger) {
    throw new Error("The active Options control did not render");
  }
  return trigger;
}

function repositoryHeader(): HTMLElement | null {
  return document.body.querySelector<HTMLElement>(REPOSITORY_HEADER_SELECTOR);
}

const BRANCHES_REGION = "Branches";
const OPTIONS = "Options";
const VIEW = "View";
const RE_SORTED_BY = /^Sorted by/;
let restoreWidth: (() => void) | undefined;
const REPOSITORY_HEADER_SELECTOR =
  '[role="columnheader"][data-column-id="repo"]';
const PRIORITY_HEADER_SELECTOR = `[role="columnheader"][data-column-id="${BRANCH_PRIORITY_COLUMN_ID}"]`;
const PRIORITY_LABEL = branchColumnLabel(BRANCH_PRIORITY_COLUMN_ID);
const REPOSITORY = { name: "Repository" } as const;
const RESET_VIEW = { name: "Reset view" } as const;
