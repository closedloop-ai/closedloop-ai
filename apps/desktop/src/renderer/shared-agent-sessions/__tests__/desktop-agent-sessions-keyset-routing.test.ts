import {
  type AgentSessionListResponse,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session";
import type { AgentSessionKeysetListPage } from "@repo/api/src/types/agent-session-list-contract";
import { LIST_PAGE_CAPABILITY } from "@repo/api/src/types/list-page-contract";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import type {
  AgentSessionQueryFilters,
  AgentSessionsDataSource,
} from "@repo/app/agents/data-source/agent-sessions-data-source";
import { ApiError } from "@repo/app/shared/api/api-error";
import { describe, expect, it, vi } from "vitest";
import { readLocalSessionsListPage } from "../../../shared/local-sessions-list-page";
import { createDesktopCloudPrimaryAgentSessionsDataSource } from "../desktop-agent-sessions-data-source";
import {
  CLOUD_FRESH_SESSIONS_SOURCE_STATE,
  DesktopSessionsStableIdentityError,
  getDesktopSessionsListSourceState,
  LOCAL_FALLBACK_SESSIONS_SOURCE_STATE,
} from "../desktop-session-source-precedence";
import { readLocalAgentSessionsKeysetPage } from "../local-agent-sessions-keyset";

const FILTERS: AgentSessionQueryFilters = { statuses: ["active"] };
const LIMIT = 2;
const CLOUD_CURSOR = "cloud-cursor";

function sessionRow(id: string) {
  return createAgentSessionListItemFixture({ id, externalSessionId: id });
}

function cloudRow(id: string): AgentSessionKeysetListPage["items"][number] {
  return { ...sessionRow(id), status: SESSION_STATUS.ACTIVE };
}

function cloudPage(
  ...items: AgentSessionKeysetListPage["items"]
): AgentSessionKeysetListPage {
  return {
    items,
    total: 3,
    hasMore: true,
    nextCursor: CLOUD_CURSOR,
    pageInfo: {
      capability: LIST_PAGE_CAPABILITY,
      limit: LIMIT,
      now: "2026-11-05T00:00:00.000Z",
    },
  };
}

function localList(rowCount: number): AgentSessionsDataSource["list"] {
  const items = Array.from({ length: rowCount }, (_, index) =>
    sessionRow(`local-${index}`)
  );
  return vi.fn(
    (filters: AgentSessionQueryFilters): Promise<AgentSessionListResponse> => {
      const offset = filters.offset ?? 0;
      return Promise.resolve({
        items: items.slice(offset, offset + (filters.limit ?? items.length)),
        total: items.length,
        viewerScope: AgentSessionViewerScope.Self,
      });
    }
  );
}

function source(
  scope: string,
  overrides: Partial<AgentSessionsDataSource>
): AgentSessionsDataSource {
  return {
    scope,
    listPage: () => Promise.reject(new Error("listPage unused")),
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    list: vi.fn(() => Promise.reject(new Error(`${scope} list`))),
    detail: vi.fn((id: string) =>
      Promise.reject(new Error(`${scope} detail ${id}`))
    ),
    usage: vi.fn(() => Promise.reject(new Error(`${scope} usage`))),
    analytics: vi.fn(() => Promise.reject(new Error(`${scope} analytics`))),
    pageData: vi.fn(() => Promise.reject(new Error(`${scope} pageData`))),
    ...overrides,
  };
}

function composite(
  cloudListPage: AgentSessionsDataSource["listPage"],
  localRowCount = 3
) {
  const list = localList(localRowCount);
  const localListPage = vi.fn(
    (
      request: Parameters<NonNullable<AgentSessionsDataSource["listPage"]>>[0]
    ) =>
      readLocalAgentSessionsKeysetPage(
        (pageRequest) => readLocalSessionsListPage(pageRequest, list),
        request
      )
  );
  const cloudListGroups = vi.fn(() =>
    Promise.reject(new Error("cloud groups"))
  );
  const cloudSource = source("cloud", {
    listPage: cloudListPage,
    listGroups: cloudListGroups,
  });
  const localSource = source("local", { listPage: localListPage });
  const reportCloudReadFailure = vi.fn();
  const dataSource = createDesktopCloudPrimaryAgentSessionsDataSource({
    cloudSource,
    identity: { organizationId: "org-1", userId: "user-1" },
    localSource,
    reportCloudReadFailure,
  });
  return {
    cloudListGroups,
    cloudSource,
    dataSource,
    localListPage,
    localSource,
    reportCloudReadFailure,
  };
}

function listPageOf(dataSource: AgentSessionsDataSource) {
  const listPage = dataSource.listPage;
  if (!listPage) {
    throw new Error("the composite source serves no keyset page");
  }
  return listPage;
}

describe("Desktop cloud-primary Sessions keyset walk", () => {
  it("serves the cloud page and routes its rows' detail to the cloud", async () => {
    const harness = composite(
      vi.fn(() => Promise.resolve(cloudPage(cloudRow("cloud-0"))))
    );

    const page = await listPageOf(harness.dataSource)({
      filters: FILTERS,
      limit: LIMIT,
    });

    expect(page.items.map((item) => item.id)).toEqual(["cloud-0"]);
    expect(getDesktopSessionsListSourceState(page)).toBe(
      CLOUD_FRESH_SESSIONS_SOURCE_STATE
    );
    expect(harness.localListPage).not.toHaveBeenCalled();
    await expect(harness.dataSource.detail("cloud-0")).rejects.toThrow(
      "cloud detail cloud-0"
    );
  });

  it("falls back to the local walk when the cloud fails a first page, and keeps walking it", async () => {
    const cloudError = new Error("cloud unavailable");
    const cloudListPage = vi.fn(() => Promise.reject(cloudError));
    const harness = composite(cloudListPage);
    const listPage = listPageOf(harness.dataSource);

    const first = await listPage({ filters: FILTERS, limit: LIMIT });
    expect(first.items.map((item) => item.id)).toEqual(["local-0", "local-1"]);
    expect(first.total).toBe(3);
    expect(getDesktopSessionsListSourceState(first)).toBe(
      LOCAL_FALLBACK_SESSIONS_SOURCE_STATE
    );
    expect(harness.reportCloudReadFailure).toHaveBeenCalledWith(cloudError);

    const second = await listPage({
      filters: FILTERS,
      limit: LIMIT,
      cursor: first.nextCursor,
    });
    expect(second.items.map((item) => item.id)).toEqual(["local-2"]);
    expect(second.hasMore).toBe(false);
    expect(cloudListPage).toHaveBeenCalledTimes(1);
    await expect(harness.dataSource.detail("local-2")).rejects.toThrow(
      "local detail local-2"
    );
  });

  it("routes a held local row to the local source however many rows the walk holds", async () => {
    const rowCount = 8025;
    const harness = composite(
      vi.fn(() => Promise.reject(new Error("cloud unavailable"))),
      rowCount
    );

    const page = await listPageOf(harness.dataSource)({
      filters: FILTERS,
      limit: rowCount,
    });

    expect(page.items).toHaveLength(rowCount);
    await expect(harness.dataSource.detail("local-0")).rejects.toThrow(
      "local detail local-0"
    );
  });

  it("fails a cloud cursor's page rather than resuming it locally", async () => {
    const cloudError = new Error("cloud unavailable");
    const harness = composite(vi.fn(() => Promise.reject(cloudError)));

    await expect(
      listPageOf(harness.dataSource)({
        filters: FILTERS,
        limit: LIMIT,
        cursor: CLOUD_CURSOR,
      })
    ).rejects.toBe(cloudError);
    expect(harness.localListPage).not.toHaveBeenCalled();
  });

  it("surfaces an authorization failure instead of falling back", async () => {
    const forbidden = new ApiError("Forbidden", 403);
    const harness = composite(vi.fn(() => Promise.reject(forbidden)));

    await expect(
      listPageOf(harness.dataSource)({ filters: FILTERS, limit: LIMIT })
    ).rejects.toBe(forbidden);
    expect(harness.localListPage).not.toHaveBeenCalled();
    expect(harness.reportCloudReadFailure).not.toHaveBeenCalled();
  });

  it("reads grouped headers and a group's page from the cloud alone (PLN-2291 D-2.7)", async () => {
    const cloudError = new Error("cloud unavailable");
    const harness = composite(vi.fn(() => Promise.reject(cloudError)));

    await expect(
      listPageOf(harness.dataSource)({
        filters: FILTERS,
        limit: LIMIT,
        group: { groupBy: "status", groupKey: "active" },
      })
    ).rejects.toBe(cloudError);
    expect(harness.localListPage).not.toHaveBeenCalled();
    const { listGroups } = harness.dataSource;
    if (!listGroups) {
      throw new Error("the composite source serves no grouped read");
    }
    await expect(
      listGroups({
        filters: FILTERS,
        limit: LIMIT,
        groupBy: "status",
      })
    ).rejects.toThrow("cloud groups");
    expect(harness.cloudListGroups).toHaveBeenCalledTimes(1);
  });

  it("quarantines a cloud page's ambiguous rows and reports them, as list does", async () => {
    const harness = composite(
      vi.fn(() =>
        Promise.resolve(
          cloudPage(cloudRow("cloud-0"), cloudRow("cloud-1"), {
            ...cloudRow("cloud-0"),
            id: "cloud-0-copy",
          })
        )
      )
    );

    const served = await listPageOf(harness.dataSource)({
      filters: FILTERS,
      limit: LIMIT,
    });

    expect(served.items.map((item) => item.id)).toEqual(["cloud-1"]);
    expect(harness.reportCloudReadFailure).toHaveBeenCalledWith(
      expect.any(DesktopSessionsStableIdentityError)
    );
    expect(harness.localListPage).not.toHaveBeenCalled();
  });

  it("falls back to the local walk when no cloud row has a stable identity", async () => {
    const harness = composite(
      vi.fn(() =>
        Promise.resolve(
          cloudPage({ ...cloudRow("cloud-0"), externalSessionId: " " })
        )
      )
    );

    const served = await listPageOf(harness.dataSource)({
      filters: FILTERS,
      limit: LIMIT,
    });

    expect(served.items.map((item) => item.id)).toEqual(["local-0", "local-1"]);
    expect(harness.reportCloudReadFailure).toHaveBeenCalledWith(
      expect.any(DesktopSessionsStableIdentityError)
    );
  });

  it("rethrows the cloud failure when the local walk refuses the request too", async () => {
    const cloudError = new Error("cloud unavailable");
    const harness = composite(vi.fn(() => Promise.reject(cloudError)));

    await expect(
      listPageOf(harness.dataSource)({
        filters: {
          ...FILTERS,
          sorts: ["repo:asc", "cost:desc", "started:asc"],
        },
        limit: LIMIT,
      })
    ).rejects.toBe(cloudError);
    expect(harness.localListPage).toHaveBeenCalledTimes(1);
  });
});
