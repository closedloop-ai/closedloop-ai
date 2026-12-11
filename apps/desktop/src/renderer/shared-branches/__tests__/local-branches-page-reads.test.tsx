import type { BranchQueryFilters } from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListPageMode,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import { makeBranchAnalytics } from "@repo/app/branches/components/branch-analytics-fixtures";
import {
  type BranchesDataSource,
  createHttpBranchesDataSource,
} from "@repo/app/branches/data-source/branches-data-source";
import { BranchesDataSourceProvider } from "@repo/app/branches/data-source/provider";
import { useBranchesPageData } from "@repo/app/branches/hooks/use-branches";
import { makeBranchServerPage } from "@repo/app/branches/test-fixtures/branch-server-page-fixture";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DesktopApi } from "../../types/desktop-api";
import { createLocalBranchesDataSource } from "../local-branches-data-source";

describe("Branches page reads (ISS-14253)", () => {
  it("re-reads only the Desktop local list on a page turn, never its analytics", async () => {
    const reads = localReads();

    await turnOnePage(reads.source);

    expect(reads.list.mock.calls.map(([request]) => request?.offset)).toEqual([
      0,
      BRANCH_LIST_SERVER_PAGE_SIZE,
    ]);
    expect(reads.analytics).toHaveBeenCalledOnce();
    expect(reads.analytics.mock.calls[0]?.[0]).not.toHaveProperty("limit");
    expect(reads.analytics.mock.calls[0]?.[0]).not.toHaveProperty("offset");
  });

  it("reads Desktop local through the same list and analytics calls as web", async () => {
    const local = localReads();
    const web = httpReads();

    await turnOnePage(local.source);
    await turnOnePage(web.source);

    expect(local.list).toHaveBeenCalledTimes(web.listOffsets().length);
    expect(local.list.mock.calls.map(([request]) => request?.offset)).toEqual(
      web.listOffsets()
    );
    expect(local.analytics).toHaveBeenCalledTimes(web.analyticsReads());
  });
});

const SORT = {
  sortKey: BranchListSortKey.LastActivity,
  sortDir: BranchListSortDirection.Desc,
} as const;

function pageFilters(offset: number): BranchQueryFilters {
  return {
    pageMode: BranchListPageMode.Server,
    limit: BRANCH_LIST_SERVER_PAGE_SIZE,
    offset,
    ...SORT,
  };
}

function PageProbe({ offset }: { offset: number }) {
  const page = useBranchesPageData(pageFilters(offset));
  return (
    <span data-testid="page-read">
      {page.data?.list && !page.isPlaceholderData && page.data.analytics
        ? `settled:${offset}`
        : "pending"}
    </span>
  );
}

async function turnOnePage(source: BranchesDataSource): Promise<void> {
  const tree = (offset: number) => (
    <AppCoreStoryProviders>
      <BranchesDataSourceProvider dataSource={source}>
        <PageProbe offset={offset} />
      </BranchesDataSourceProvider>
    </AppCoreStoryProviders>
  );
  const view = render(tree(0));
  await waitFor(() =>
    expect(screen.getByTestId("page-read").textContent).toBe("settled:0")
  );
  view.rerender(tree(BRANCH_LIST_SERVER_PAGE_SIZE));
  await waitFor(() =>
    expect(screen.getByTestId("page-read").textContent).toBe(
      `settled:${BRANCH_LIST_SERVER_PAGE_SIZE}`
    )
  );
  view.unmount();
}

function localReads() {
  const list = vi.fn<DesktopApi["branchesApi"]["list"]>(async () =>
    makeBranchServerPage()
  );
  const analytics = vi.fn<DesktopApi["branchesApi"]["analytics"]>(async () =>
    makeBranchAnalytics()
  );
  const source = createLocalBranchesDataSource({
    branchesApi: {
      list,
      analytics,
      detail: vi.fn(async () => null),
      trace: vi.fn(async () => []),
      usage: vi.fn(() => new Promise<never>(() => undefined)),
    },
  });
  return { source, list, analytics };
}

function httpReads() {
  const paths: string[] = [];
  const get = <T,>(path: string): Promise<T> => {
    paths.push(path);
    if (path.startsWith("/branches/analytics")) {
      return Promise.resolve(makeBranchAnalytics() as T);
    }
    if (path.startsWith("/branches/list-status-ordering")) {
      return Promise.resolve({} as T);
    }
    return Promise.resolve(makeBranchServerPage() as T);
  };
  return {
    source: createHttpBranchesDataSource({ get }),
    listOffsets: () =>
      paths
        .filter((path) => path.startsWith("/branches?"))
        .map((path) =>
          Number(
            new URL(path, "https://closedloop.test").searchParams.get("offset")
          )
        ),
    analyticsReads: () =>
      paths.filter((path) => path.startsWith("/branches/analytics")).length,
  };
}
