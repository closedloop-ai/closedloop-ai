import type {
  BranchAnalytics,
  BranchListResponse,
  BranchPageDetail,
  BranchUsageSummary,
} from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListCapability,
  BranchListFacetAvailability,
  BranchListPageMode,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import {
  BranchTraceCompletenessState,
  BranchTraceUnavailableReason,
  unavailableBranchTraceResult,
} from "@repo/api/src/types/branch-trace";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
} from "@repo/api/src/types/list-query-expression";
import { BranchListField } from "@repo/api/src/types/list-query-fields";
import { ReadSource } from "@repo/api/src/types/read-source";
import { ApiError } from "@repo/app/shared/api/api-error";
import { describe, expect, it, vi } from "vitest";
import {
  LOCAL_BRANCH_READ,
  SHARED_BRANCHES_NOT_FOUND_CODE,
  SHARED_BRANCHES_SOURCE_ERROR_CODE,
} from "../../../shared/shared-branches-contract";
import type { DesktopApi } from "../../types/desktop-api";
import { createLocalBranchesDataSource } from "../local-branches-data-source";

const LIST: BranchListResponse = { items: [], total: 3, viewerScope: "self" };
const USAGE = { totalBranches: 3 } as unknown as BranchUsageSummary;
const ANALYTICS = { viewerScope: "self" } as unknown as BranchAnalytics;
const DETAIL = { id: "repo%2Fowner::main" } as unknown as BranchPageDetail;

type BranchesApi = DesktopApi["branchesApi"];

function fakeDesktopApi(
  overrides: Partial<BranchesApi> = {},
  onDbChanged?: DesktopApi["onDbChanged"]
): Parameters<typeof createLocalBranchesDataSource>[0] {
  return {
    branchesApi: {
      list: vi.fn(async () => LIST),
      detail: vi.fn(async () => DETAIL),
      trace: vi.fn(async () => []),
      usage: vi.fn(async () => USAGE),
      analytics: vi.fn(async () => ANALYTICS),
      ...overrides,
    },
    onDbChanged,
  };
}

describe("createLocalBranchesDataSource", () => {
  it("identifies as the local scope", () => {
    expect(createLocalBranchesDataSource(fakeDesktopApi()).scope).toBe("local");
  });

  it("normalizes a legacy raw trace array without inferring complete membership", async () => {
    const source = createLocalBranchesDataSource(fakeDesktopApi());

    await expect(source.trace("branch-1")).resolves.toMatchObject({
      items: [],
      qualifyingSessionCount: null,
      completeness: {
        state: BranchTraceCompletenessState.Unavailable,
        reason: BranchTraceUnavailableReason.LegacyResponse,
      },
    });
  });

  it("preserves a current typed trace result and degrades IPC failure explicitly", async () => {
    const current = unavailableBranchTraceResult(
      [],
      BranchTraceUnavailableReason.Permission
    );
    const currentSource = createLocalBranchesDataSource(
      fakeDesktopApi({ trace: vi.fn(async () => current) })
    );
    await expect(currentSource.trace("branch-1")).resolves.toEqual(current);

    const failedSource = createLocalBranchesDataSource(
      fakeDesktopApi({
        trace: vi.fn(() => Promise.reject(new Error("private path"))),
      })
    );
    await expect(failedSource.trace("branch-1")).resolves.toMatchObject({
      items: [],
      completeness: {
        state: BranchTraceCompletenessState.Unavailable,
        reason: BranchTraceUnavailableReason.Unknown,
      },
    });
  });

  it("propagates request cancellation without serializing the signal over IPC", async () => {
    const abortError = Object.assign(new Error("cancelled"), {
      name: "AbortError",
    });
    const trace = vi.fn(() => Promise.reject(abortError));
    const source = createLocalBranchesDataSource(fakeDesktopApi({ trace }));
    const controller = new AbortController();

    await expect(
      source.trace("branch-1", { signal: controller.signal })
    ).rejects.toBe(abortError);
    expect(trace).toHaveBeenCalledWith("branch-1");
  });

  it("forwards filters to the IPC reads and returns their payloads", async () => {
    const api = fakeDesktopApi();
    const source = createLocalBranchesDataSource(api);

    await expect(source.list({ repo: "x/y", owner: "alice" })).resolves.toEqual(
      { ...LIST, readSource: ReadSource.Local }
    );
    await expect(source.usage({ status: "merged" })).resolves.toBe(USAGE);
    await expect(source.analytics({})).resolves.toBe(ANALYTICS);

    expect(api.branchesApi.list).toHaveBeenCalledWith({
      ...LOCAL_BRANCH_READ,
      repo: "x/y",
      owner: "alice",
    });
    expect(api.branchesApi.usage).toHaveBeenCalledWith({
      ...LOCAL_BRANCH_READ,
      status: "merged",
    });
    expect(api.branchesApi.analytics).toHaveBeenCalledWith(LOCAL_BRANCH_READ);
  });

  it("returns a server-page list read stamped local", async () => {
    const api = fakeDesktopApi({
      list: vi.fn(async () => currentServerList()),
    });
    const source = createLocalBranchesDataSource(api);

    await expect(source.list(serverPageRequest())).resolves.toEqual({
      ...currentServerList(),
      readSource: ReadSource.Local,
    });
    expect(api.branchesApi.list).toHaveBeenCalledOnce();
  });

  it("rejects a server-mode list that is not a server page without a second read", async () => {
    const api = fakeDesktopApi();
    const source = createLocalBranchesDataSource(api);
    const request = {
      pageMode: BranchListPageMode.Server,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 20,
      startDate: "2026-08-01T00:00:00.000Z",
      sortKey: BranchListSortKey.LastActivity,
      sortDir: BranchListSortDirection.Desc,
    };

    await expect(source.list(request)).rejects.toMatchObject({
      status: 500,
      code: SHARED_BRANCHES_SOURCE_ERROR_CODE,
    });

    expect(api.branchesApi.list).toHaveBeenNthCalledWith(1, {
      ...LOCAL_BRANCH_READ,
      pageMode: request.pageMode,
      limit: request.limit,
      offset: request.offset,
      [LIST_QUERY_EXPRESSION_PARAM]: {
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [
          {
            field: BranchListField.LastActivity,
            operator: ListFilterOperator.IsBetween,
            min: request.startDate,
          },
        ],
        sorts: [{ field: request.sortKey, direction: request.sortDir }],
      },
    });
    expect(api.branchesApi.list).toHaveBeenCalledOnce();
  });

  it("keeps one IPC read when the current main returns the complete v1 envelope", async () => {
    const list = vi.fn(async () => currentServerList());
    const source = createLocalBranchesDataSource(fakeDesktopApi({ list }));

    await source.list(serverPageRequest());

    expect(list).toHaveBeenCalledOnce();
  });

  it("keeps a capability-bearing IPC response whose nested objects carry additive fields (ISS-8884)", async () => {
    const list = currentServerList();
    const facets = list.facets;
    if (!facets) {
      throw new Error("fixture must carry facets");
    }
    const skewedList: Record<string, unknown> = {
      ...list,
      pageInfo: { ...list.pageInfo, generatedBy: "newer-main" },
      facets: {
        ...facets,
        phases: facets.names,
        names: {
          ...facets.names,
          note: "additive",
          options: [{ id: "a", label: "A", count: 1, description: "x" }],
        },
      },
    };
    const listRead = vi.fn(
      async () => skewedList as unknown as BranchListResponse
    );
    const source = createLocalBranchesDataSource(
      fakeDesktopApi({ list: listRead })
    );

    await expect(source.list(serverPageRequest())).resolves.toMatchObject({
      items: [],
      total: 3,
    });
    expect(listRead).toHaveBeenCalledOnce();
  });

  it.each([
    { name: "null facets", override: { facets: null } },
    {
      name: "partial page info",
      override: {
        pageInfo: { capability: BranchListCapability.ServerPaginationV1 },
      },
    },
    {
      name: "invalid optional map",
      override: { sessionBranchCount: { broken: 0 } },
    },
  ])(
    "rejects a capability-bearing IPC response with $name",
    async ({ override }) => {
      const current = {
        ...currentServerList(),
        ...override,
      } as BranchListResponse;
      const list = vi.fn(async () => current);
      const source = createLocalBranchesDataSource(fakeDesktopApi({ list }));

      await expect(source.list(serverPageRequest())).rejects.toMatchObject({
        status: 500,
        code: SHARED_BRANCHES_SOURCE_ERROR_CODE,
      });
      expect(list).toHaveBeenCalledOnce();
    }
  );

  it("forwards forced list refresh requests to the IPC contract", async () => {
    const api = fakeDesktopApi();
    const source = createLocalBranchesDataSource(api);

    await expect(
      source.list({ repo: "x/y", forceRefresh: true })
    ).resolves.toEqual({ ...LIST, readSource: ReadSource.Local });

    expect(api.branchesApi.list).toHaveBeenCalledWith({
      ...LOCAL_BRANCH_READ,
      repo: "x/y",
      forceRefresh: true,
    });
  });

  it("preserves an explicit readSource from the IPC list payload", async () => {
    const api = fakeDesktopApi({
      list: vi.fn(async () => ({ ...LIST, readSource: ReadSource.Fallback })),
    });
    const source = createLocalBranchesDataSource(api);

    await expect(source.list({})).resolves.toMatchObject({
      readSource: ReadSource.Fallback,
    });
  });

  it("returns a present detail unchanged", async () => {
    const api = fakeDesktopApi();
    const source = createLocalBranchesDataSource(api);
    await expect(source.detail("repo%2Fowner::main")).resolves.toBe(DETAIL);
    expect(api.branchesApi.detail).toHaveBeenCalledWith({
      ...LOCAL_BRANCH_READ,
      id: "repo%2Fowner::main",
    });
  });

  it("forwards forced detail refresh requests to the IPC contract", async () => {
    const api = fakeDesktopApi();
    const source = createLocalBranchesDataSource(api);

    await expect(
      source.detail("repo%2Fowner::main", { forceRefresh: true })
    ).resolves.toBe(DETAIL);

    expect(api.branchesApi.detail).toHaveBeenCalledWith({
      ...LOCAL_BRANCH_READ,
      id: "repo%2Fowner::main",
      forceRefresh: true,
    });
  });

  it("rejects a missing detail as a 404 ApiError instead of resolving null", async () => {
    const source = createLocalBranchesDataSource(
      fakeDesktopApi({ detail: vi.fn(async () => null) })
    );

    const error = await source.detail("missing").catch((caught) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(404);
    expect(error.code).toBe(SHARED_BRANCHES_NOT_FOUND_CODE);
  });

  it("maps a source failure to a sanitized 500 ApiError without leaking the raw error", async () => {
    const source = createLocalBranchesDataSource(
      fakeDesktopApi({
        list: vi.fn(() =>
          Promise.reject(new Error("sql error reading /Users/secret/cwd"))
        ),
      })
    );

    const error = await source.list({}).catch((caught) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(500);
    expect(error.code).toBe(SHARED_BRANCHES_SOURCE_ERROR_CODE);
    expect(error.message).toBe("Branches source failed.");
    expect(error.message).not.toContain("secret");
  });

  it("maps a detail source failure to a 500 (not a 404)", async () => {
    const source = createLocalBranchesDataSource(
      fakeDesktopApi({ detail: vi.fn(() => Promise.reject(new Error("boom"))) })
    );

    const error = await source.detail("x").catch((caught) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(500);
    expect(error.code).toBe(SHARED_BRANCHES_SOURCE_ERROR_CODE);
  });

  it("wires subscribe to onDbChanged as a broad change (branchId undefined)", () => {
    const unsubscribe = vi.fn();
    const onDbChanged = vi.fn(
      (_cb: (payload: { sessionId?: string }) => void) => unsubscribe
    );
    const source = createLocalBranchesDataSource(
      fakeDesktopApi({}, onDbChanged)
    );

    const onChange = vi.fn();
    const stop = source.subscribe?.(onChange);
    expect(onDbChanged).toHaveBeenCalledTimes(1);

    const forward = onDbChanged.mock.calls[0]?.[0];
    forward?.({ sessionId: "session-9" });
    expect(onChange).toHaveBeenCalledWith({});

    stop?.();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("omits subscribe when the preload exposes no live branch events", () => {
    const source = createLocalBranchesDataSource(fakeDesktopApi());
    expect(source.subscribe).toBeUndefined();
  });
});

function currentServerList(): BranchListResponse {
  const emptyFacet = {
    availability: BranchListFacetAvailability.Complete,
    options: [],
  };
  return {
    ...LIST,
    pageInfo: {
      capability: BranchListCapability.ServerPaginationV1,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 0,
      requestedOffset: 0,
      now: "2026-08-18T18:00:00.000Z",
    },
    facets: {
      names: emptyFacet,
      owners: emptyFacet,
      collaborators: emptyFacet,
      statuses: emptyFacet,
      pullRequests: emptyFacet,
      lastActiveRanges: emptyFacet,
      repositories: emptyFacet,
      tags: emptyFacet,
    },
  };
}

function serverPageRequest() {
  return {
    pageMode: BranchListPageMode.Server,
    limit: BRANCH_LIST_SERVER_PAGE_SIZE,
    offset: 0,
    sortKey: BranchListSortKey.LastActivity,
    sortDir: BranchListSortDirection.Desc,
  };
}

describe("createLocalBranchesDataSource listQuery", () => {
  it("sends the list read's facets and sort as one expression", async () => {
    const api = fakeDesktopApi({
      list: vi.fn(async () => currentServerList()),
    });
    const source = createLocalBranchesDataSource(api);
    const page = {
      pageMode: BranchListPageMode.Server,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 0,
    };

    await source.list({
      ...page,
      owners: ["alice"],
      sortKey: BranchListSortKey.Owner,
      sortDir: BranchListSortDirection.Asc,
    });

    expect(api.branchesApi.list).toHaveBeenCalledWith({
      ...LOCAL_BRANCH_READ,
      ...page,
      [LIST_QUERY_EXPRESSION_PARAM]: {
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [
          {
            field: BranchListField.Owner,
            operator: ListFilterOperator.IsAnyOf,
            values: ["alice"],
          },
        ],
        sorts: [
          {
            field: BranchListSortKey.Owner,
            direction: BranchListSortDirection.Asc,
          },
        ],
      },
    });
  });

  it("keeps the legacy params for a request the expression cannot state", async () => {
    const api = fakeDesktopApi();
    const source = createLocalBranchesDataSource(api);

    await source.list({ repo: "acme/web" });

    expect(api.branchesApi.list).toHaveBeenCalledWith({
      ...LOCAL_BRANCH_READ,
      repo: "acme/web",
    });
  });
});
