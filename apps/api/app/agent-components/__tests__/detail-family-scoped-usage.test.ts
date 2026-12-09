import { AgentComponentInvocationAttributionStatus } from "@repo/api/src/types/agent-component-invocation";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
  listByArtifactIds: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: { listByArtifactIds: mocks.listByArtifactIds },
}));

import {
  buildInventoryRow,
  buildServiceDb,
} from "@/__tests__/support/agent-components/service-db-double";
import { agentComponentsService } from "../service";

const ORG = "org-iss-10341";
const KIND = "skill";
const KEY = "frankenstein";
const INVENTORY_ID = "ac-frankenstein";
const FINGERPRINT = "d".repeat(64);
const OTHER_HASH = "e".repeat(64);
const CONTENT_HASH_SLUG = `${KIND}::${FINGERPRINT}`;
const NAME_SLUG = `${KIND}::${KEY}`;
const MATCHED_INVOCATION_ROWS = 36;

type UsageFixture = {
  id: string;
  agentSessionId: string;
  invocationCount: number;
  componentVersionHash: string | null;
  definitionVersionId: string | null;
};

function usageRow(overrides: Partial<UsageFixture> = {}): UsageFixture {
  return {
    id: "u-1",
    agentSessionId: "sess-1",
    invocationCount: 1,
    componentVersionHash: null,
    definitionVersionId: null,
    ...overrides,
  };
}

const FAMILY_USAGE: readonly UsageFixture[] = [
  usageRow({ id: "u-bare-a", agentSessionId: "sess-1", invocationCount: 40 }),
  usageRow({ id: "u-bare-b", agentSessionId: "sess-2", invocationCount: 29 }),
  usageRow({
    id: "u-this-version",
    agentSessionId: "sess-3",
    invocationCount: 4,
    componentVersionHash: FINGERPRINT,
  }),
  usageRow({
    id: "u-other-version",
    agentSessionId: "sess-4",
    invocationCount: 1,
    componentVersionHash: OTHER_HASH,
  }),
];
const FAMILY_INVOCATIONS = 74;
const FAMILY_SESSIONS = 4;

function passesContentScope(
  where: Record<string, unknown>,
  row: UsageFixture
): boolean {
  const arms = where.OR as
    | {
        componentVersionHash?: { in?: string[] };
        definitionVersion?: unknown;
      }[]
    | undefined;
  if (!arms) {
    return true;
  }
  return arms.some((arm) => {
    if (arm.componentVersionHash?.in) {
      return (
        row.componentVersionHash !== null &&
        arm.componentVersionHash.in.includes(row.componentVersionHash)
      );
    }
    if (arm.definitionVersion) {
      return row.definitionVersionId !== null;
    }
    return false;
  });
}

function usageGroupBy(rows: readonly UsageFixture[]) {
  return vi.fn((args: { where?: Record<string, unknown> }) => {
    const where = args.where ?? {};
    const fkIds = (where.agentComponentId as { in?: string[] } | undefined)?.in;
    const admitted = rows.filter(
      (row) =>
        (!fkIds || fkIds.includes(INVENTORY_ID)) &&
        passesContentScope(where, row)
    );
    return Promise.resolve(
      admitted.map((row) => ({
        agentComponentId: INVENTORY_ID,
        agentSessionId: row.agentSessionId,
        gitBranch: "",
        harness: null,
        componentKind: KIND,
        componentKey: KEY,
        componentVersionHash: row.componentVersionHash,
        definitionVersionId: row.definitionVersionId,
        _sum: { invocationCount: row.invocationCount, errorCount: 0 },
        _max: { lastInvokedAt: null },
      }))
    );
  });
}

function installDb(rows: readonly UsageFixture[] = FAMILY_USAGE) {
  const db = buildServiceDb({
    agentComponent: {
      findMany: vi.fn().mockResolvedValue([
        buildInventoryRow({
          id: INVENTORY_ID,
          organizationId: ORG,
          componentKind: KIND,
          componentKey: KEY,
          name: KEY,
          contentHash: FINGERPRINT,
        }),
      ]),
    },
    agentComponentVersion: {
      findMany: vi.fn((args: { where?: Record<string, unknown> }) => {
        if (args.where?.definitionVersion) {
          return Promise.resolve([]);
        }
        return Promise.resolve([
          { componentKey: KEY, contentHash: FINGERPRINT },
        ]);
      }),
    },
    agentComponentInvocation: {
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([
        {
          attributionStatus: AgentComponentInvocationAttributionStatus.Matched,
          _count: { _all: MATCHED_INVOCATION_ROWS },
        },
      ]),
    },
    agentComponentSessionUsage: {
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: usageGroupBy(rows),
    },
  });
  mocks.withDb.mockImplementation((cb: (db: unknown) => unknown) => cb(db));
  mocks.withDb.tx.mockImplementation((cb: (db: unknown) => unknown) => cb(db));
  return db;
}

function locCostSessionIds(db: Record<string, unknown>): string[] {
  const delegate = db.sessionDetail as {
    findMany: { mock: { calls: [{ where?: Record<string, unknown> }][] } };
  };
  const seen = new Set<string>();
  for (const [args] of delegate.findMany.mock.calls) {
    const ids = (args.where?.artifactId as { in?: string[] } | undefined)?.in;
    for (const id of ids ?? []) {
      seen.add(id);
    }
  }
  return [...seen].sort();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listByArtifactIds.mockResolvedValue([]);
});

describe("agent-component detail — one population per page (ISS-10341)", () => {
  it("reports the family total on a content-hash route, not a measured 0", async () => {
    installDb();

    const detail = await agentComponentsService.getDetailForOrg(
      ORG,
      CONTENT_HASH_SLUG
    );

    expect(detail?.invocations).toBe(FAMILY_INVOCATIONS);
    expect(detail?.sessions).toBe(FAMILY_SESSIONS);
    expect(detail?.invocationRows?.total).toBe(MATCHED_INVOCATION_ROWS);
    expect(detail?.invocationRows?.unmatchedCount).toBe(0);
  });

  it("makes the content-hash and name routes agree, row set for row set", async () => {
    installDb();
    const byHash = await agentComponentsService.getDetailForOrg(
      ORG,
      CONTENT_HASH_SLUG
    );

    installDb();
    const byName = await agentComponentsService.getDetailForOrg(ORG, NAME_SLUG);

    expect(byHash?.invocations).toBe(byName?.invocations);
    expect(byHash?.sessions).toBe(byName?.sessions);
    expect(byHash?.usageSessions?.length).toBe(byName?.usageSessions?.length);
  });

  it("counts a SIBLING byte-version's usage — the family includes it", async () => {
    installDb();

    const detail = await agentComponentsService.getDetailForOrg(
      ORG,
      CONTENT_HASH_SLUG
    );

    expect(detail?.usageSessions?.map((s) => s.sessionId).sort()).toEqual([
      "sess-1",
      "sess-2",
      "sess-3",
      "sess-4",
    ]);
  });

  it("hands the FULL family session set to the LOC/cost lane", async () => {
    const db = installDb();

    await agentComponentsService.getDetailForOrg(ORG, CONTENT_HASH_SLUG);

    expect(locCostSessionIds(db)).toEqual([
      "sess-1",
      "sess-2",
      "sess-3",
      "sess-4",
    ]);
  });

  it("asks its usage lanes no content-version question at all", async () => {
    const db = installDb();

    await agentComponentsService.getDetailForOrg(ORG, CONTENT_HASH_SLUG);

    const groupBy = (
      db.agentComponentSessionUsage as {
        groupBy: { mock: { calls: [{ where?: Record<string, unknown> }][] } };
      }
    ).groupBy;
    for (const [args] of groupBy.mock.calls) {
      expect(JSON.stringify(args.where ?? {})).not.toContain(FINGERPRINT);
    }
  });

  it("still returns nothing for a fingerprint that is nobody's family", async () => {
    const db = buildServiceDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      agentComponentVersion: { findMany: vi.fn().mockResolvedValue([]) },
      agentComponentSessionUsage: {
        findMany: vi.fn().mockResolvedValue([]),
        groupBy: vi.fn().mockResolvedValue([]),
      },
    });
    mocks.withDb.mockImplementation((cb: (db: unknown) => unknown) => cb(db));
    mocks.withDb.tx.mockImplementation((cb: (db: unknown) => unknown) =>
      cb(db)
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORG,
      `${KIND}::${OTHER_HASH}`
    );

    expect(detail).toBeNull();
  });
});
