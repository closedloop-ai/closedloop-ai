import { BranchListGroupField } from "@repo/api/src/types/branch-list-contract";
import { BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY } from "@repo/api/src/types/branches-list-column-controls-flag";
import type { BranchesServerGroupsRead } from "@repo/app/branches/hooks/use-branches-server-groups";
import { adaptBranchRows } from "@repo/app/branches/lib/branch-row-adapter";
import { pagedListCellId } from "@repo/app/shared/hooks/use-paged-list-cells";
import { isGridChromeRowId } from "@repo/design-system/lib/grid-table-v2-chrome-rows";
import { fireEvent, screen, waitFor } from "@testing-library/react";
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
const { flagEnabledOptionalMock } = vi.hoisted(() => ({
  flagEnabledOptionalMock: vi.fn<(flag: string) => boolean>(() => false),
}));
const { useBranchesServerGroupsMock } = vi.hoisted(() => ({
  useBranchesServerGroupsMock: vi.fn<
    (input: unknown) => BranchesServerGroupsRead
  >(() => ({ serverGroups: undefined, isPending: false })),
}));

vi.mock("@repo/app/branches/hooks/use-branches-server-groups", () => ({
  useBranchesServerGroups: useBranchesServerGroupsMock,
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
  useGitHubIntegrationStatus: () => ({
    data: { connected: true },
    isPending: false,
  }),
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
  useFeatureFlagEnabled: () => false,
  useFeatureFlagEnabledOptional: (flag: string) =>
    flagEnabledOptionalMock(flag),
  useFeatureFlagGateOptional: (flag: string) => ({
    enabled: flagEnabledOptionalMock(flag),
    isReady: true,
  }),
  useFeatureFlagGate: () => ({ enabled: false, isReady: true }),
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;

const RE_REPOSITORY_HEADER = /Repository/;
const GROUP_BUTTON_NAME = "Group";
const ADA = "Ada Lovelace";
const GRACE = "Grace Hopper";
const ROW_SELECTOR = "[data-grid-row-id]";
const ADAPTER_FLAGS: ReadonlySet<string> = new Set([]);

function dataRows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(ROW_SELECTOR)].filter(
    (row) => !isGridChromeRowId(row.dataset.gridRowId ?? "")
  );
}
const ROWS = [
  makeBranchRow({ branchName: "feature/a", id: "branch-a", owner: ADA }),
  makeBranchRow({ branchName: "feature/b", id: "branch-b", owner: GRACE }),
];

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
    pageDataResult({ list: makeListResponse(ROWS) })
  );
  flagEnabledOptionalMock.mockReset();
  flagEnabledOptionalMock.mockImplementation((flag) => ADAPTER_FLAGS.has(flag));
  useBranchesServerGroupsMock.mockReset();
  useBranchesServerGroupsMock.mockReturnValue(NO_SERVER_GROUPS);
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe("BranchesPage column controls (ISS-9676)", () => {
  it("bands the rows it renders when a grouping dimension is picked", async () => {
    flagEnabledOptionalMock.mockImplementation(
      (flag) =>
        ADAPTER_FLAGS.has(flag) ||
        flag === BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY
    );
    render(<BranchesPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: GROUP_BUTTON_NAME })
    );
    fireEvent.click(
      screen.getByRole("combobox", { name: "Primary grouping field" })
    );
    fireEvent.click(await screen.findByRole("option", { name: "Owner" }));

    for (const band of [ADA, GRACE]) {
      await waitFor(() =>
        expect(
          screen.getByRole("button", { expanded: true, name: band })
        ).toBeInTheDocument()
      );
    }
    expect(dataRows()).toHaveLength(ROWS.length);
  });

  it("keeps sorting but not grouping while the flag is off", async () => {
    render(<BranchesPage />);

    await waitFor(() => expect(dataRows()).toHaveLength(ROWS.length));
    expect(
      screen.queryByRole("button", { name: GROUP_BUTTON_NAME })
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Sort" })).toBeInTheDocument();
    expect(
      screen
        .getByRole("columnheader", { name: RE_REPOSITORY_HEADER })
        .querySelector("button")
    ).not.toBeNull();
  });

  it("ISS-13020 AC-1: the toolbar Sort reads 'Sort' with no active chip at the default ordering", async () => {
    render(<BranchesPage />);

    await waitFor(() => expect(dataRows()).toHaveLength(ROWS.length));

    expect(screen.getByRole("button", { name: "Sort" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear sort" })).toBeNull();
  });
});

describe("BranchesPage server-counted groups (ISS-14421)", () => {
  it("states each band's population count and renders each group's own rows", async () => {
    flagEnabledOptionalMock.mockImplementation(
      (flag) =>
        ADAPTER_FLAGS.has(flag) ||
        flag === BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY
    );
    const rows = adaptBranchRows(ROWS);
    const adaPopulation = 30;
    useBranchesServerGroupsMock.mockImplementation((input) =>
      hasGrouping(input)
        ? {
            isPending: false,
            serverGroups: {
              grouping: { groupBy: BranchListGroupField.Owner },
              headers: rows.map((row, index) => ({
                key: row.ownerKey ?? row.owner,
                label: row.owner,
                count: index === 0 ? adaPopulation : 1,
              })),
              rows,
              cellRowIds: Object.fromEntries(
                rows.map((row) => [
                  pagedListCellId(row.ownerKey ?? row.owner, null),
                  [row.id],
                ])
              ),
              continuation: undefined,
              total: adaPopulation + 1,
              isError: false,
              refetch: () => undefined,
              sources: null,
            },
          }
        : NO_SERVER_GROUPS
    );
    render(<BranchesPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: GROUP_BUTTON_NAME })
    );
    fireEvent.click(
      screen.getByRole("combobox", { name: "Primary grouping field" })
    );
    fireEvent.click(await screen.findByRole("option", { name: "Owner" }));

    const adaBand = await screen.findByRole("button", {
      expanded: true,
      name: new RegExp(`${ADA}\\s*${adaPopulation}`),
    });
    expect(dataRows()).toHaveLength(ROWS.length);
    expect(adaBand.closest("[data-grid-cell-id]")?.textContent).not.toContain(
      "feature/b"
    );
    expect(useBranchesServerGroupsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        enabled: true,
        filters: expect.objectContaining({ pageMode: "server" }),
      })
    );
  });

  it("opens the grouped read beside a page read that is still pending, not after it", async () => {
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({ isPending: true })
    );
    render(<BranchesPage />);

    await waitFor(() =>
      expect(useBranchesServerGroupsMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ enabled: true })
      )
    );
  });
});

function hasGrouping(input: unknown): boolean {
  return (
    typeof input === "object" &&
    input !== null &&
    "grouping" in input &&
    input.grouping !== undefined
  );
}

const NO_SERVER_GROUPS: BranchesServerGroupsRead = {
  serverGroups: undefined,
  isPending: false,
};
