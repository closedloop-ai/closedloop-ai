import type { BranchAnalytics } from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListPageMode,
} from "@repo/api/src/types/branch-list-contract";
import { CONTINUOUS_SCROLL_LISTS_FLAG_KEY } from "@repo/api/src/types/continuous-scroll-lists-flag";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../../shared/api/api-error";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { BranchesDataSourceProvider } from "../../data-source/provider";
import { useBranchesPageData } from "../use-branches";
import {
  ANALYTICS_FIXTURE,
  legacyServerPageList,
  renderServerPageProbe,
  serverPageList,
  spyingSource,
} from "./server-page-test-utils";

const SERVER_PAGE_FILTERS = {
  pageMode: BranchListPageMode.Server,
  limit: BRANCH_LIST_SERVER_PAGE_SIZE,
  offset: 0,
};

describe("useBranchesPageData server-page reads", () => {
  it("appends the server continuation without repeating rows (ISS-13709)", async () => {
    const source = spyingSource("http-branch-continuation");
    const first = serverPageList("branch-a");
    const second = serverPageList("branch-b");
    if (!(first.pageInfo && second.pageInfo)) {
      throw new Error("The fixture must serve bounded pages");
    }
    const nextCursor = "v1:branch-continuation-fixture";
    source.listSpy
      .mockResolvedValueOnce({
        ...first,
        pageInfo: { ...first.pageInfo, continuation: { nextCursor } },
      })
      .mockResolvedValueOnce({
        ...second,
        items: [...first.items, ...second.items],
        pageInfo: {
          ...second.pageInfo,
          offset: BRANCH_LIST_SERVER_PAGE_SIZE,
          requestedOffset: BRANCH_LIST_SERVER_PAGE_SIZE,
          continuation: {},
        },
      });
    renderServerPageProbe(source, false, true);
    fireEvent.click(
      await screen.findByRole("button", { name: "Load next fixture page" })
    );
    await waitFor(() =>
      expect(screen.getByTestId("server-page-rows")).toHaveTextContent(
        "branch-a, branch-b"
      )
    );
    expect(source.listSpy).toHaveBeenNthCalledWith(1, SERVER_PAGE_FILTERS);
    expect(source.listSpy).toHaveBeenNthCalledWith(2, {
      ...SERVER_PAGE_FILTERS,
      offsetCursor: nextCursor,
    });
    expect(
      screen.queryByRole("button", { name: "Load next fixture page" })
    ).not.toBeInTheDocument();
  });

  it("ends a repaired continuation without appending the earlier page", async () => {
    const source = spyingSource("http-branch-repaired-continuation");
    const first = serverPageList("branch-a");
    const repaired = serverPageList("branch-moved-into-first-page");
    if (!(first.pageInfo && repaired.pageInfo)) {
      throw new Error("The fixture must serve bounded pages");
    }
    source.listSpy
      .mockResolvedValueOnce({
        ...first,
        pageInfo: {
          ...first.pageInfo,
          continuation: { nextCursor: "fixture-cursor" },
        },
      })
      .mockResolvedValueOnce({
        ...repaired,
        pageInfo: {
          ...repaired.pageInfo,
          requestedOffset: BRANCH_LIST_SERVER_PAGE_SIZE,
          continuation: {},
        },
      });
    renderServerPageProbe(source, false, true);
    fireEvent.click(
      await screen.findByRole("button", { name: "Load next fixture page" })
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Load next fixture page" })
      ).not.toBeInTheDocument()
    );
    expect(screen.getByTestId("server-page-rows")).toHaveTextContent(
      "branch-a"
    );
    expect(screen.getByTestId("server-page-rows")).not.toHaveTextContent(
      "branch-moved-into-first-page"
    );
  });

  it.each([true, undefined])(
    "keeps loaded rows and exposes append error when a continued page loses its cursor (hasMore %j)",
    async (hasMore) => {
      const source = spyingSource("http-branch-incomplete-continuation");
      const first = serverPageList("branch-a");
      const second = serverPageList("branch-b");
      if (!(first.pageInfo && second.pageInfo)) {
        throw new Error("The fixture must serve bounded pages");
      }
      const nextCursor = `v1:${"a".repeat(64)}:25:1791900000000`;
      source.listSpy.mockImplementation(async (filters) =>
        filters.offsetCursor
          ? {
              ...second,
              total: 60,
              hasMore,
              pageInfo: {
                ...second.pageInfo,
                offset: BRANCH_LIST_SERVER_PAGE_SIZE,
                requestedOffset: BRANCH_LIST_SERVER_PAGE_SIZE,
                continuation: {},
              },
            }
          : {
              ...first,
              hasMore: true,
              pageInfo: { ...first.pageInfo, continuation: { nextCursor } },
            }
      );
      renderServerPageProbe(source, false, true);
      fireEvent.click(
        await screen.findByRole("button", { name: "Load next fixture page" })
      );

      expect(await screen.findByText("Append failed")).toBeVisible();
      expect(screen.getByTestId("server-page-rows")).toHaveTextContent(
        "branch-a"
      );
      expect(screen.getByTestId("server-page-rows")).not.toHaveTextContent(
        "branch-b"
      );
      expect(source.listSpy).toHaveBeenCalledWith({
        ...SERVER_PAGE_FILTERS,
        offsetCursor: nextCursor,
      });
    }
  );

  it.each([
    { status: 400, reads: "page 1 again", retried: SERVER_PAGE_FILTERS },
    {
      status: 503,
      reads: "the same cursor",
      retried: {
        ...SERVER_PAGE_FILTERS,
        offsetCursor: "v1:branch-retry-fixture",
      },
    },
  ])(
    "Retry after a $status continuation failure reads $reads (ISS-13709)",
    async ({ status, retried }) => {
      const source = spyingSource(`http-branch-retry-${status}`);
      const first = serverPageList("branch-a");
      if (!first.pageInfo) {
        throw new Error("The fixture must serve bounded pages");
      }
      const firstPage = {
        ...first,
        hasMore: true,
        pageInfo: {
          ...first.pageInfo,
          continuation: { nextCursor: "v1:branch-retry-fixture" },
        },
      };
      source.listSpy
        .mockResolvedValueOnce(firstPage)
        .mockRejectedValueOnce(new ApiError("Fixture refusal", status))
        .mockResolvedValueOnce(firstPage);
      renderServerPageProbe(source, false, true);
      fireEvent.click(
        await screen.findByRole("button", { name: "Load next fixture page" })
      );
      fireEvent.click(
        await screen.findByRole("button", { name: "Retry fixture page" })
      );

      await waitFor(() => expect(source.listSpy).toHaveBeenCalledTimes(3));
      expect(source.listSpy).toHaveBeenNthCalledWith(3, retried);
      expect(screen.getByTestId("server-page-rows")).toHaveTextContent(
        "branch-a"
      );
    }
  );
  it("renders server-page list rows while analytics is still pending", async () => {
    let resolveAnalytics: ((value: BranchAnalytics) => void) | undefined;
    const analyticsPending = new Promise<BranchAnalytics>((resolve) => {
      resolveAnalytics = resolve;
    });
    const source = spyingSource("http-pending-analytics");
    source.listSpy.mockResolvedValue(serverPageList("server-page-branch"));
    source.analyticsSpy.mockReturnValue(analyticsPending);

    renderServerPageProbe(source, true);

    await waitFor(() =>
      expect(screen.getByTestId("server-page-row")).toHaveTextContent(
        "server-page-branch"
      )
    );
    expect(source.listSpy).toHaveBeenCalledWith(SERVER_PAGE_FILTERS);
    await waitFor(
      () =>
        expect(source.analyticsSpy).toHaveBeenCalledWith({
          pageMode: BranchListPageMode.Server,
        }),
      { timeout: 1000 }
    );
    expect(screen.getByTestId("server-page-analytics")).toHaveTextContent(
      "analytics:pending"
    );

    resolveAnalytics?.(ANALYTICS_FIXTURE);
  });

  it("reads the list even when the producer states no status ordering", async () => {
    const source = spyingSource("http-ordering-unavailable");
    source.listStatusOrderingSpy.mockResolvedValue(null);
    source.listSpy.mockResolvedValue(serverPageList("server-page-branch"));
    source.analyticsSpy.mockResolvedValue(ANALYTICS_FIXTURE);

    renderServerPageProbe(source);

    await waitFor(() =>
      expect(screen.getByTestId("server-page-row")).toHaveTextContent(
        "server-page-branch"
      )
    );
    expect(source.listSpy).toHaveBeenCalledWith(SERVER_PAGE_FILTERS);
  });

  it("reuses the served status ordering across same-filter remounts", async () => {
    const source = spyingSource("http-ordering-cache");
    source.listSpy.mockResolvedValue(serverPageList("server-page-branch"));
    source.analyticsSpy.mockResolvedValue(ANALYTICS_FIXTURE);

    const firstRender = renderServerPageProbe(source);

    await waitFor(() =>
      expect(screen.getByTestId("server-page-row")).toHaveTextContent(
        "server-page-branch"
      )
    );
    firstRender.unmount();

    renderServerPageProbe(source);

    await waitFor(() =>
      expect(screen.getByTestId("server-page-row")).toHaveTextContent(
        "server-page-branch"
      )
    );
    expect(source.listStatusOrderingSpy).toHaveBeenCalledTimes(1);
    expect(source.listSpy).toHaveBeenCalledWith(SERVER_PAGE_FILTERS);
  });

  it("narrows analytics to the legacy window after a server-page list legacy fallback", async () => {
    const source = spyingSource("http-legacy-fallback");
    source.listSpy.mockResolvedValue(legacyServerPageList("legacy-branch"));
    source.analyticsSpy.mockResolvedValue(ANALYTICS_FIXTURE);

    renderServerPageProbe(source);

    await waitFor(() =>
      expect(screen.getByTestId("server-page-row")).toHaveTextContent(
        "legacy-branch"
      )
    );
    await waitFor(() => expect(source.analyticsSpy).toHaveBeenCalledWith({}));
    expect(source.analyticsSpy).toHaveBeenLastCalledWith({});
  });

  // Team-lead ruling on ADV-1 (2026-11-26, Daveth may override): the flat walk
  // re-reads every loaded page on the list cadence, as the grouped Branches
  // reads do, so a change to that cadence must be deliberate.
  it("polls the flat continuation walk every 120 s on a pull-only source (ISS-13709)", async () => {
    const source = spyingSource("http-branch-walk-poll");
    const first = serverPageList("branch-a");
    if (!first.pageInfo) {
      throw new Error("The fixture must serve bounded pages");
    }
    source.listSpy.mockResolvedValue({
      ...first,
      pageInfo: {
        ...first.pageInfo,
        continuation: { nextCursor: "v1:branch-walk-poll-fixture" },
      },
    });
    let client: QueryClient | undefined;
    function WalkProbe() {
      client = useQueryClient();
      const result = useBranchesPageData(SERVER_PAGE_FILTERS);
      return (
        <span data-testid="walk-rows">
          {result.data?.list.items.map((item) => item.id).join(", ")}
        </span>
      );
    }
    render(
      <AppCoreStoryProviders enabledFlags={[CONTINUOUS_SCROLL_LISTS_FLAG_KEY]}>
        <BranchesDataSourceProvider dataSource={source}>
          <WalkProbe />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() =>
      expect(screen.getByTestId("walk-rows")).toHaveTextContent("branch-a")
    );
    const walk = client
      ?.getQueryCache()
      .getAll()
      .find((query) => query.queryKey.at(-1) === "continuation");
    const options = walk?.observers[0]?.options;
    if (!(walk && options)) {
      throw new Error("The flat continuation walk must be mounted");
    }
    const interval = options.refetchInterval;
    expect(typeof interval === "function" ? interval(walk) : interval).toBe(
      120_000
    );
    expect(options.refetchIntervalInBackground).not.toBe(true);
  });
});
