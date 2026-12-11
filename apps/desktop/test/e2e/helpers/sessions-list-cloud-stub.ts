import type {
  ListPage,
  ListPageGroups,
  ListPageInfo,
} from "@repo/api/src/types/list-page-contract";

const LIST_PAGE_CAPABILITY: ListPageInfo["capability"] = "keyset_pagination_v1";
const VIEWER_SCOPE_ORGANIZATION = "organization";
const LIST_LIMIT = 25;

export const CLOUD_STUB_ROW_COUNT = 3;

export function cloudStubRowName(index: number): string {
  return `ISS-14076 cloud session ${index + 1}`;
}

export function sessionsListStubBody(
  params: URLSearchParams,
  userId: string
): unknown {
  return sessionsListStubBodyFor(params, cloudRows(userId));
}

export function sessionsListStubBodyFor(
  params: URLSearchParams,
  rows: readonly Record<string, unknown>[],
  now: Date = new Date()
): unknown {
  const pageInfo: ListPageInfo = {
    capability: LIST_PAGE_CAPABILITY,
    limit: LIST_LIMIT,
    now: now.toISOString(),
  };
  const secondary = params.get("secondaryGroupBy");
  const groups: ListPageGroups = {
    groups: [
      {
        key: stubGroupKey(params.get("groupBy")),
        count: rows.length,
        ...(secondary === null
          ? {}
          : {
              subgroups: [
                {
                  key: stubGroupKey(secondary),
                  count: rows.length,
                },
              ],
            }),
      },
    ],
    total: rows.length,
    pageInfo,
  };
  const keysetPage: ListPage<unknown> = {
    items: [...rows],
    total: rows.length,
    hasMore: false,
    pageInfo,
  };
  const legacyList = {
    items: [...rows],
    total: rows.length,
    viewerScope: VIEWER_SCOPE_ORGANIZATION,
  };
  if (params.get("view") === "groups") {
    return groups;
  }
  return params.get("pageMode") === "keyset" ? keysetPage : legacyList;
}

function cloudRows(userId: string): Record<string, unknown>[] {
  return Array.from({ length: CLOUD_STUB_ROW_COUNT }, (_unused, index) =>
    cloudStubRow(index, userId)
  );
}

export function cloudStubRow(
  index: number,
  userId: string,
  nowMs: number = Date.now()
): Record<string, unknown> {
  const minuteMs = 60_000;
  const at = new Date(nowMs - (index + 1) * minuteMs).toISOString();
  return {
    agentCount: 1,
    awaitingInputSince: null,
    baseBranch: null,
    branch: null,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    computeTarget: {
      id: "iss-14076-compute-target",
      isOnline: true,
      lastAgentSessionSyncAt: at,
      lastSeenAt: at,
      machineName: "ISS-14076 machine",
    },
    cwd: null,
    endedAt: at,
    errorCount: 0,
    estimatedCost: 0,
    externalSessionId: `iss-14076-external-${index + 1}`,
    harness: "claude",
    id: `00000000-0000-4000-8000-00000001407${index + 1}`,
    inputTokens: 0,
    lastActivityAt: at,
    lastSyncedAt: at,
    model: null,
    name: cloudStubRowName(index),
    outputTokens: 0,
    priority: null,
    prs: [],
    prsMerged: 0,
    project: null,
    repositoryFullName: null,
    sourceArtifactId: null,
    sourceLoopId: null,
    startedAt: at,
    status: INACTIVE_STATUS,
    toolUseCount: 0,
    updatedAt: at,
    user: {
      avatarUrl: null,
      email: "ada@example.com",
      firstName: "Ada",
      id: userId,
      lastName: "Lovelace",
    },
    worktreePath: null,
  };
}

function stubGroupKey(field: string | null): string | null {
  return field === STATUS_GROUP_FIELD ? INACTIVE_STATUS : null;
}

const STATUS_GROUP_FIELD = "status";
const INACTIVE_STATUS = "inactive";
