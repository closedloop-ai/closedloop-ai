import {
  AgentComponentKind,
  ComponentResolvedState,
} from "@repo/api/src/types/agent-component";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildComputeTarget,
  buildInventoryRow,
  buildServiceDb,
} from "@/__tests__/support/agent-components/service-db-double";
import {
  orphanFixtureFindMany,
  type WhereClause,
} from "@/__tests__/support/agent-components/usage-lane-doubles";
import {
  DetailUsageAggregateFailedEvent,
  detailUsageAggregateFailureThrottle,
} from "@/app/agent-components/detail-usage-failure-telemetry";
import { MAX_ORG_ORPHAN_USAGE_ROWS } from "@/app/agent-components/plugin-child-usage";
import { DETAIL_USAGE_SNAPSHOT_TX_TIMEOUT_MS } from "@/app/agent-components/service/detail-usage-identity";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  listByArtifactIds: vi.fn(),
  logError: vi.fn(),
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
}));

vi.mock("@repo/observability/log", () => ({
  log: {
    error: mocks.logError,
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: {
    listByArtifactIds: mocks.listByArtifactIds,
  },
}));

import { agentComponentsService } from "../service";

const ORGANIZATION_ID = "org-1";
const SESSION_ID = "session-orphan";
const COMPONENT_KEY = "my-skill";
const ORPHAN_SLUG = encodeComponentSlug(
  AgentComponentKind.Skill,
  COMPONENT_KEY,
  null
);

const REQUEST_NOW = new Date("2026-08-13T14:21:03.000Z");
const FIRST_INVOKED_AT = new Date("2026-01-04T09:30:00.000Z");
const LAST_INVOKED_AT = new Date("2026-03-21T18:45:00.000Z");
const TRUNCATED_FIRST_INVOKED_AT = new Date("2025-09-02T07:15:00.000Z");
const FOLD_WINDOW_START = new Date("2025-11-02T08:00:00.000Z");
const FOLD_INTERIOR_EARLY = new Date("2026-01-09T10:00:00.000Z");
const FOLD_INTERIOR_LATE = new Date("2026-02-14T12:00:00.000Z");
const FOLD_WINDOW_END = new Date("2026-05-30T21:00:00.000Z");
const AGGREGATE_FAILURE_MESSAGE = "statement timeout";
const capturedTxOptions: TxOptions[] = [];

type SeenBounds = {
  firstInvokedAt: Date | null;
  lastInvokedAt: Date | null;
};

function orphanUsageRow(bounds: SeenBounds, agentSessionId = SESSION_ID) {
  return {
    agentSessionId,
    invocationCount: 3,
    errorCount: 0,
    gitBranch: "",
    harness: "claude",
    componentKind: AgentComponentKind.Skill,
    componentKey: COMPONENT_KEY,
    definitionVersionId: null,
    firstInvokedAt: bounds.firstInvokedAt,
    lastInvokedAt: bounds.lastInvokedAt,
    session: {
      artifactId: SESSION_ID,
      artifact: { organizationId: ORGANIZATION_ID },
    },
  };
}

function installOrphanOnlyDb(
  rows: readonly ReturnType<typeof orphanUsageRow>[],
  aggregateBounds: SeenBounds = { firstInvokedAt: null, lastInvokedAt: null }
) {
  const client = buildOrphanOnlyClient(rows, aggregateBounds);
  installClients(client.db);
  return client.aggregate;
}

function buildOrphanOnlyClient(
  rows: readonly ReturnType<typeof orphanUsageRow>[],
  aggregateBounds: SeenBounds = { firstInvokedAt: null, lastInvokedAt: null },
  aggregateRejects = false
) {
  const aggregate = vi.fn(async (args: AggregateArgs) => {
    await Promise.resolve();
    if (aggregateRejects) {
      throw new Error(AGGREGATE_FAILURE_MESSAGE);
    }
    if (args._sum) {
      return {
        _sum: {
          invocationCount: rows.reduce(
            (sum, row) => sum + row.invocationCount,
            0
          ),
        },
      };
    }
    return {
      _min: { firstInvokedAt: aggregateBounds.firstInvokedAt },
      _max: { lastInvokedAt: aggregateBounds.lastInvokedAt },
    };
  });
  const resolved = <T>(value: T) => vi.fn(async (): Promise<T> => value);

  const db = {
    agentComponent: { findMany: resolved([]) },
    agentComponentSessionUsage: {
      findMany: vi.fn((args: { where?: WhereClause }) =>
        Promise.resolve(orphanFixtureFindMany(rows, args?.where))
      ),
      aggregate,
      groupBy: resolved(
        [...new Set(rows.map((row) => row.agentSessionId))].map(
          (agentSessionId) => ({ agentSessionId })
        )
      ),
    },
    artifactLink: { findMany: resolved([]) },
    sessionDetail: { findMany: resolved([]) },
    agentComponentInvocation: {
      findMany: resolved([]),
      groupBy: resolved([]),
    },
    definitionVersion: { findMany: resolved([]) },
  };
  return { aggregate, db };
}

function installClients(pooled: unknown, snapshot: unknown = pooled) {
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(pooled)
  );
  mocks.withDb.tx.mockImplementation(
    (callback: (client: unknown) => unknown, options?: TxOptions) => {
      capturedTxOptions.push(options ?? {});
      return callback(snapshot);
    }
  );
}

describe("getDetailForOrg — orphan-only seen window (ISS-5577)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedTxOptions.length = 0;
    mocks.listByArtifactIds.mockResolvedValue([]);
    detailUsageAggregateFailureThrottle.clear();
    vi.useFakeTimers();
    vi.setSystemTime(REQUEST_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reports the usage rows' own invocation window, not the request clock", async () => {
    const aggregate = installOrphanOnlyDb([
      orphanUsageRow({
        firstInvokedAt: FIRST_INVOKED_AT,
        lastInvokedAt: LAST_INVOKED_AT,
      }),
    ]);

    const result = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      ORPHAN_SLUG
    );

    expect(result?.firstSeenAt).toBe(FIRST_INVOKED_AT.toISOString());
    expect(result?.lastSeenAt).toBe(LAST_INVOKED_AT.toISOString());
    expect(result?.firstSeenAt).not.toBe(REQUEST_NOW.toISOString());
    expect(result?.lastSeenAt).not.toBe(REQUEST_NOW.toISOString());
    expect(aggregate).not.toHaveBeenCalled();
  });

  it("reports an empty window when no usage row recorded a timestamp", async () => {
    installOrphanOnlyDb([
      orphanUsageRow({ firstInvokedAt: null, lastInvokedAt: null }),
    ]);

    const result = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      ORPHAN_SLUG
    );

    expect(result?.firstSeenAt).toBe("");
    expect(result?.lastSeenAt).toBe("");
  });

  it("folds the earliest and latest instants across every untruncated row, not one row's", async () => {
    const aggregate = installOrphanOnlyDb([
      orphanUsageRow(
        {
          firstInvokedAt: FOLD_INTERIOR_EARLY,
          lastInvokedAt: FOLD_INTERIOR_LATE,
        },
        "session-interior"
      ),
      orphanUsageRow(
        { firstInvokedAt: FOLD_WINDOW_START, lastInvokedAt: FOLD_WINDOW_END },
        "session-widest"
      ),
      orphanUsageRow(
        {
          firstInvokedAt: FOLD_INTERIOR_LATE,
          lastInvokedAt: FOLD_INTERIOR_LATE,
        },
        "session-narrow"
      ),
    ]);

    const result = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      ORPHAN_SLUG
    );

    expect(aggregate).not.toHaveBeenCalled();
    expect({
      firstSeenAt: result?.firstSeenAt,
      lastSeenAt: result?.lastSeenAt,
    }).toEqual({
      firstSeenAt: FOLD_WINDOW_START.toISOString(),
      lastSeenAt: FOLD_WINDOW_END.toISOString(),
    });
  });

  it("keeps the window a real row proved when a later row recorded no timestamps", async () => {
    const aggregate = installOrphanOnlyDb([
      orphanUsageRow(
        { firstInvokedAt: FOLD_WINDOW_START, lastInvokedAt: FOLD_WINDOW_END },
        "session-stamped"
      ),
      orphanUsageRow(
        { firstInvokedAt: null, lastInvokedAt: null },
        "session-unstamped"
      ),
    ]);

    const result = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      ORPHAN_SLUG
    );

    expect(aggregate).not.toHaveBeenCalled();
    expect({
      firstSeenAt: result?.firstSeenAt,
      lastSeenAt: result?.lastSeenAt,
    }).toEqual({
      firstSeenAt: FOLD_WINDOW_START.toISOString(),
      lastSeenAt: FOLD_WINDOW_END.toISOString(),
    });
  });

  it("falls back to the uncapped aggregate when a lane came back at its row cap", async () => {
    const cappedRows = Array.from({ length: MAX_ORG_ORPHAN_USAGE_ROWS }, () =>
      orphanUsageRow({
        firstInvokedAt: FIRST_INVOKED_AT,
        lastInvokedAt: LAST_INVOKED_AT,
      })
    );
    const aggregate = installOrphanOnlyDb(cappedRows, {
      firstInvokedAt: TRUNCATED_FIRST_INVOKED_AT,
      lastInvokedAt: LAST_INVOKED_AT,
    });

    const result = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      ORPHAN_SLUG
    );

    expect(seenBoundsCalls(aggregate)).toBe(1);
    expect(result?.firstSeenAt).toBe(TRUNCATED_FIRST_INVOKED_AT.toISOString());
    expect(result?.firstSeenAt).not.toBe(FIRST_INVOKED_AT.toISOString());
  });

  it("reads the usage lanes under a snapshot, so a concurrent relink cannot 404 the only row", async () => {
    const postRelinkPool = buildOrphanOnlyClient([]);
    const snapshot = buildOrphanOnlyClient([
      orphanUsageRow({
        firstInvokedAt: FIRST_INVOKED_AT,
        lastInvokedAt: LAST_INVOKED_AT,
      }),
    ]);
    installClients(postRelinkPool.db, snapshot.db);

    const result = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      ORPHAN_SLUG
    );

    expect(result).not.toBeNull();
    expect(result?.firstSeenAt).toBe(FIRST_INVOKED_AT.toISOString());
    expect(snapshot.db.agentComponentSessionUsage.findMany).toHaveBeenCalled();
    expect(capturedTxOptions[0]?.isolationLevel).toBe(
      mocks.Prisma.TransactionIsolationLevel.RepeatableRead
    );
    expect(capturedTxOptions[0]?.timeout).toBe(
      DETAIL_USAGE_SNAPSHOT_TX_TIMEOUT_MS
    );
  });

  it("issues the capped-lane aggregate inside that same snapshot", async () => {
    const cappedRows = Array.from({ length: MAX_ORG_ORPHAN_USAGE_ROWS }, () =>
      orphanUsageRow({
        firstInvokedAt: FIRST_INVOKED_AT,
        lastInvokedAt: LAST_INVOKED_AT,
      })
    );
    const pool = buildOrphanOnlyClient(cappedRows);
    const snapshot = buildOrphanOnlyClient(cappedRows, {
      firstInvokedAt: TRUNCATED_FIRST_INVOKED_AT,
      lastInvokedAt: LAST_INVOKED_AT,
    });
    installClients(pool.db, snapshot.db);

    const result = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      ORPHAN_SLUG
    );

    expect(seenBoundsCalls(snapshot.aggregate)).toBe(1);
    expect(pool.aggregate).not.toHaveBeenCalled();
    expect(result?.firstSeenAt).toBe(TRUNCATED_FIRST_INVOKED_AT.toISOString());
  });

  it("returns an unknown window, not a 500, when the seen-bounds aggregate rejects", async () => {
    const cappedRows = Array.from({ length: MAX_ORG_ORPHAN_USAGE_ROWS }, () =>
      orphanUsageRow({
        firstInvokedAt: FIRST_INVOKED_AT,
        lastInvokedAt: LAST_INVOKED_AT,
      })
    );
    const failing = buildOrphanOnlyClient(cappedRows, undefined, true);
    installClients(failing.db);

    const result = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      ORPHAN_SLUG
    );

    expect(seenBoundsCalls(failing.aggregate)).toBe(1);
    expect(result?.id).toBe(ORPHAN_SLUG);
    expect(result?.firstSeenAt).toBe("");
    expect(result?.lastSeenAt).toBe("");
    expect(result?.firstSeenAt).not.toBe(FIRST_INVOKED_AT.toISOString());
    expect(mocks.logError).toHaveBeenCalledWith(
      DetailUsageAggregateFailedEvent.SeenBounds,
      expect.objectContaining({
        error: AGGREGATE_FAILURE_MESSAGE,
        kind: AgentComponentKind.Skill,
        organizationId: ORGANIZATION_ID,
      })
    );
  });

  it("reports an empty window when the inventory rows carry no seen timestamps", async () => {
    installInventoryOnlyDb();

    const result = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Mcp, INVENTORY_KEY, null)
    );

    expect(result?.id).toBe(INVENTORY_ID);
    expect(result?.firstSeenAt).toBe("");
    expect(result?.lastSeenAt).toBe("");
  });
});

describe("agentComponentsService.listForOrg — seen window parity (ISS-5577)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedTxOptions.length = 0;
    mocks.listByArtifactIds.mockResolvedValue([]);
    vi.useFakeTimers();
    vi.setSystemTime(REQUEST_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reports an empty window when the inventory row carries no seen timestamps", async () => {
    installClients(
      buildServiceDb({
        agentComponent: {
          findMany: vi
            .fn()
            .mockResolvedValue([
              buildInventoryRow({ firstSeenAt: null, lastSeenAt: null }),
            ]),
        },
      })
    );

    const result = await agentComponentsService.listForOrg(ORGANIZATION_ID, {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0].firstSeenAt).toBe("");
    expect(result.items[0].lastSeenAt).toBe("");
    expect(result.items[0].firstSeenAt).not.toBe(REQUEST_NOW.toISOString());
    expect(Number.isNaN(Date.parse(result.items[0].firstSeenAt))).toBe(true);
  });
});

const INVENTORY_ID = "canonical-uuid-1";
const INVENTORY_KEY = "my-mcp";

function installInventoryOnlyDb() {
  const db = buildServiceDb({
    agentComponent: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: INVENTORY_ID,
          computeTargetId: "target-1",
          componentKind: AgentComponentKind.Mcp,
          componentKey: INVENTORY_KEY,
          externalComponentId: `mcp::${INVENTORY_KEY}`,
          harness: "claude",
          name: "My MCP",
          sourceUrl: null,
          installPath: null,
          packId: null,
          scope: null,
          projectPath: null,
          description: null,
          metadata: null,
          content: null,
          contentHash: null,
          resolvedState: ComponentResolvedState.Unresolved,
          variantsTruncated: false,
          variantsTruncatedReason: null,
          firstSeenAt: null,
          lastSeenAt: null,
          computeTarget: buildComputeTarget("target-1", "user-1"),
          sessionUsages: [],
        },
      ]),
    },
  });

  installClients(db);
}

type AggregateArgs = {
  where: { OR: unknown[] };
  _sum?: { invocationCount: true };
  _min?: { firstInvokedAt: true };
};

function seenBoundsCalls(aggregate: { mock: { calls: AggregateArgs[][] } }) {
  return aggregate.mock.calls.filter(([args]) => args._min !== undefined)
    .length;
}

type TxOptions = { isolationLevel?: string; timeout?: number };
