import {
  BranchCommentsState,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import { ReadSource } from "@repo/api/src/types/read-source";
import { describe, expect, it, vi } from "vitest";
import { createHttpBranchesDataSource } from "../branches-data-source";
import { makeBranchRow } from "./branch-row-test-fixture";

describe("createHttpBranchesDataSource", () => {
  it("loads every paginated branch list page when no explicit pagination is requested", async () => {
    const firstPageItems = Array.from({ length: 100 }, (_, index) =>
      makeBranchRow(`branch-${index}`)
    );
    const secondPageItems = [makeBranchRow("branch-101")];
    const api = {
      get: vi
        .fn()
        .mockResolvedValueOnce({
          items: firstPageItems,
          total: 101,
          viewerScope: BranchViewerScope.Organization,
          hasMore: true,
        })
        .mockResolvedValueOnce({
          items: secondPageItems,
          total: 101,
          viewerScope: BranchViewerScope.Organization,
          hasMore: false,
        }),
    };

    const dataSource = createHttpBranchesDataSource(api);

    await expect(dataSource.list({ owner: "alice" })).resolves.toMatchObject({
      items: [...firstPageItems, ...secondPageItems],
      total: 101,
      viewerScope: BranchViewerScope.Organization,
      hasMore: false,
    });
    expect(api.get).toHaveBeenNthCalledWith(
      1,
      "/branches?owner=alice&limit=100&offset=0"
    );
    expect(api.get).toHaveBeenNthCalledWith(
      2,
      "/branches?owner=alice&limit=100&offset=100"
    );
  });

  it("serializes canonical shared filters into repeated REST query params", async () => {
    const api = {
      get: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        viewerScope: BranchViewerScope.Organization,
        hasMore: false,
      }),
    };

    const dataSource = createHttpBranchesDataSource(api);

    await dataSource.list({
      limit: 25,
      offset: 50,
      owner: "alice",
      repo: "closedloop-ai/closedloop-ai",
      search: "branches",
      startDate: "2026-07-01T00:00:00.000Z",
      status: "open",
    });

    expect(api.get).toHaveBeenCalledWith(
      "/branches?limit=25&offset=50&owner=alice&repo=closedloop-ai%2Fclosedloop-ai&search=branches&startDate=2026-07-01T00%3A00%3A00.000Z&status=open"
    );
  });

  it("loads branch comments from the Branches-owned comments route", async () => {
    const api = {
      get: vi.fn().mockResolvedValue({
        branchId: "branch-1",
        state: BranchCommentsState.UnsyncedUnknown,
        comments: [],
        budget: {
          maxComments: 100,
          pageSize: 50,
          maxBodyBytes: 16_384,
          maxResponseBytes: 524_288,
          providerTruncated: false,
          responseTruncated: false,
          omittedComments: 0,
          bodyTruncatedCount: 0,
        },
        providerProofedAt: null,
        stale: false,
        mixedProjection: false,
        prNumber: null,
        prUrl: null,
      }),
    };

    const dataSource = createHttpBranchesDataSource(api);

    await expect(dataSource.comments("branch-1")).resolves.toMatchObject({
      branchId: "branch-1",
      state: BranchCommentsState.UnsyncedUnknown,
    });
    expect(api.get).toHaveBeenCalledWith("/branches/branch-1/comments");
  });

  it("stamps readSource=cloud on an explicitly paginated list", async () => {
    const api = {
      get: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        viewerScope: BranchViewerScope.Organization,
        hasMore: false,
      }),
    };

    const dataSource = createHttpBranchesDataSource(api);

    await expect(
      dataSource.list({ limit: 25, offset: 0 })
    ).resolves.toMatchObject({ readSource: ReadSource.Cloud });
  });

  it("stamps readSource=cloud on the aggregated multi-page list", async () => {
    const api = {
      get: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        viewerScope: BranchViewerScope.Organization,
        hasMore: false,
      }),
    };

    const dataSource = createHttpBranchesDataSource(api);

    await expect(dataSource.list({})).resolves.toMatchObject({
      readSource: ReadSource.Cloud,
    });
  });

  it("preserves an explicit server-provided readSource across the aggregated list", async () => {
    const api = {
      get: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        viewerScope: BranchViewerScope.Organization,
        hasMore: false,
        readSource: ReadSource.Fallback,
      }),
    };

    const dataSource = createHttpBranchesDataSource(api);

    await expect(dataSource.list({})).resolves.toMatchObject({
      readSource: ReadSource.Fallback,
    });
  });
});
