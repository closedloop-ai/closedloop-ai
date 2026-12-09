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

import { computeDefinitionHash } from "@repo/api/src/definition-fingerprint";
import {
  buildInventoryRow,
  buildServiceDb,
} from "@/__tests__/support/agent-components/service-db-double";
import { loadVersionUsageForOrg } from "../service/detail-version-usage";

const ORG = "org-iss-10467";
const KIND = "skill";
const KEY = "frankenstein";
const INVENTORY_ID = "ac-frankenstein";
const REV_A = "a".repeat(64);
const REV_B = "b".repeat(64);
const REV_UNUSED = "c".repeat(64);
const REV_UNKNOWN = "f".repeat(64);
const SLUG = `${KIND}::${REV_A}`;

const BODY_BY_HASH: Readonly<Record<string, string>> = {
  [REV_A]: "Body of revision A.",
  [REV_B]: "Body of revision B.",
  [REV_UNUSED]: "Body of the revision nothing ran.",
};

function usageDigestFor(hash: string): string {
  return computeDefinitionHash({
    body: BODY_BY_HASH[hash] ?? "",
    frontmatter: "",
    kind: KIND,
  }).definitionHash;
}

type UsageFixture = {
  agentSessionId: string;
  invocationCount: number;
  componentVersionHash: string | null;
  definitionVersionId: string | null;
};

function usageRow(overrides: Partial<UsageFixture> = {}): UsageFixture {
  return {
    agentSessionId: "sess-1",
    invocationCount: 1,
    componentVersionHash: null,
    definitionVersionId: null,
    ...overrides,
  };
}

const FAMILY_USAGE: readonly UsageFixture[] = [
  usageRow({ agentSessionId: "sess-1", invocationCount: 40 }),
  usageRow({ agentSessionId: "sess-2", invocationCount: 29 }),
  usageRow({
    agentSessionId: "sess-3",
    invocationCount: 4,
    componentVersionHash: usageDigestFor(REV_A),
  }),
  usageRow({
    agentSessionId: "sess-5",
    invocationCount: 2,
    componentVersionHash: usageDigestFor(REV_A),
  }),
  usageRow({
    agentSessionId: "sess-4",
    invocationCount: 1,
    componentVersionHash: usageDigestFor(REV_B),
  }),
];
const UNVERSIONED_INVOCATIONS = 69;
const UNVERSIONED_SESSIONS = 2;
const VERSIONED_INVOCATIONS = 7;
const VERSIONED_SESSIONS = 3;
const REV_A_INVOCATIONS = 6;
const REV_A_SESSIONS = 2;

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

function groupByWheres(db: Record<string, unknown>): Record<string, unknown>[] {
  const delegate = db.agentComponentSessionUsage as {
    groupBy: { mock: { calls: [{ where?: Record<string, unknown> }][] } };
  };
  return delegate.groupBy.mock.calls.map(([args]) => args.where ?? {});
}

function installDb(
  rows: readonly UsageFixture[] = FAMILY_USAGE,
  versionHashes: readonly string[] = [REV_A, REV_B, REV_UNUSED],
  storedRedacted: Readonly<Record<string, StoredRedactedRevision>> = {}
) {
  const db = buildServiceDb({
    agentComponent: {
      findMany: vi.fn().mockResolvedValue([
        buildInventoryRow({
          id: INVENTORY_ID,
          organizationId: ORG,
          componentKind: KIND,
          componentKey: KEY,
          name: KEY,
          contentHash: REV_A,
        }),
      ]),
    },
    agentComponentVersion: {
      findMany: vi.fn((args: { where?: Record<string, unknown> }) => {
        if (args.where?.definitionVersion) {
          return Promise.resolve([]);
        }
        return Promise.resolve(
          versionHashes.map((contentHash) => ({
            componentKey: KEY,
            content:
              storedRedacted[contentHash]?.content ??
              BODY_BY_HASH[contentHash] ??
              "",
            usageScopeHash: storedRedacted[contentHash]?.usageScopeHash ?? null,
            contentHash,
            definitionVersion: null,
          }))
        );
      }),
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

function sessionDetailRows(
  rows: readonly {
    artifactId: string;
    tokens: number;
    estimatedCost: number | null;
  }[]
) {
  return {
    findMany: vi.fn((args: { select?: Record<string, unknown> }) => {
      if (args.select?.artifact) {
        return Promise.resolve([]);
      }
      return Promise.resolve(
        rows.map((row) => ({
          artifactId: row.artifactId,
          linesAdded: 0,
          linesRemoved: 0,
          estimatedCost: row.estimatedCost,
          inputTokens: BigInt(row.tokens - 700),
          outputTokens: BigInt(200),
          cacheReadTokens: BigInt(400),
          cacheWriteTokens: BigInt(100),
          locSource: "git",
          repositoryFullName: null,
        }))
      );
    }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listByArtifactIds.mockResolvedValue([]);
});

describe("agent-component version-usage drill-down (ISS-10467)", () => {
  it("reports one revision's own usage, not the family's", async () => {
    installDb();

    const result = await loadVersionUsageForOrg(ORG, SLUG, [REV_A]);

    expect(result?.entries).toHaveLength(1);
    expect(result?.entries[0].hash).toBe(REV_A);
    expect(result?.entries[0].invocations).toBe(REV_A_INVOCATIONS);
    expect(result?.entries[0].sessions).toBe(REV_A_SESSIONS);
  });

  it("narrows through the EMITTED content scope, and never exceeds its family", async () => {
    const db = installDb();

    const result = await loadVersionUsageForOrg(ORG, SLUG, [REV_A]);

    const familyInvocations = UNVERSIONED_INVOCATIONS + VERSIONED_INVOCATIONS;
    expect(result?.entries[0].invocations).toBeLessThan(familyInvocations);
    const scoped = groupByWheres(db).filter((where) =>
      JSON.stringify(where).includes(usageDigestFor(REV_A))
    );
    expect(scoped.length).toBeGreaterThan(0);
  });

  it("counts the version-less population instead of dropping it", async () => {
    installDb();

    const result = await loadVersionUsageForOrg(ORG, SLUG, [REV_A]);

    expect(result?.attribution.unversioned.invocations).toBe(
      UNVERSIONED_INVOCATIONS
    );
    expect(result?.attribution.unversioned.sessions).toBe(UNVERSIONED_SESSIONS);
    expect(result?.attribution.versioned.invocations).toBe(
      VERSIONED_INVOCATIONS
    );
    expect(result?.attribution.versioned.sessions).toBe(VERSIONED_SESSIONS);
  });

  it("reports a redacted revision's real usage through its stored usage digest", async () => {
    installDb(FAMILY_USAGE, [REV_A, REV_B, REV_UNUSED], {
      [REV_A]: {
        content: "Body of [REDACTED:ghp] revision A.",
        usageScopeHash: usageDigestFor(REV_A),
      },
    });

    const result = await loadVersionUsageForOrg(ORG, SLUG, [REV_A]);

    expect(result?.entries[0].invocations).toBe(REV_A_INVOCATIONS);
    expect(result?.entries[0].sessions).toBe(REV_A_SESSIONS);
  });

  it("emits a MEASURED ZERO for a revision the org holds and nothing ran", async () => {
    installDb();

    const result = await loadVersionUsageForOrg(ORG, SLUG, [REV_UNUSED]);

    expect(result?.entries[0].invocations).toBe(0);
    expect(result?.entries[0].sessions).toBe(0);
  });

  it("emits NOT-COMPUTED for a revision the family's history does not carry", async () => {
    installDb();

    const result = await loadVersionUsageForOrg(ORG, SLUG, [REV_UNKNOWN]);

    expect(result?.entries[0].invocations).toBeNull();
    expect(result?.entries[0].sessions).toBeNull();
  });

  it("answers for every requested revision, in the order requested", async () => {
    installDb();

    const result = await loadVersionUsageForOrg(ORG, SLUG, [REV_B, REV_A]);

    expect(result?.entries.map((entry) => entry.hash)).toEqual([REV_B, REV_A]);
    expect(result?.entries[0].invocations).toBe(1);
    expect(result?.entries[1].invocations).toBe(REV_A_INVOCATIONS);
  });

  it("404s a slug this org has no live component for", async () => {
    const db = buildServiceDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([]) },
      agentComponentVersion: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ componentKey: KEY, contentHash: REV_A }]),
      },
      agentComponentSessionUsage: {
        findMany: vi.fn().mockResolvedValue([]),
        groupBy: vi.fn().mockResolvedValue([]),
      },
    });
    mocks.withDb.mockImplementation((cb: (db: unknown) => unknown) => cb(db));
    mocks.withDb.tx.mockImplementation((cb: (db: unknown) => unknown) =>
      cb(db)
    );

    expect(await loadVersionUsageForOrg(ORG, SLUG, [REV_A])).toBeNull();
  });

  it("folds the revision's OWN token and cost totals, not the family's", async () => {
    const db = installDb();
    db.sessionDetail = sessionDetailRows([
      { artifactId: "sess-3", tokens: 1200, estimatedCost: 7 },
      { artifactId: "sess-5", tokens: 800, estimatedCost: 5 },
      { artifactId: "sess-1", tokens: 1000, estimatedCost: 13 },
      { artifactId: "sess-2", tokens: 1000, estimatedCost: 12 },
      { artifactId: "sess-4", tokens: 1000, estimatedCost: 13 },
    ]) as never;

    const result = await loadVersionUsageForOrg(ORG, SLUG, [REV_A]);

    expect(result?.entries[0].totalTokens).toBe(2000);
    expect(result?.entries[0].estimatedCostUsd).toBe(12);
    expect(result?.entries[0].totalTokensPartial).toBe(false);
    expect(result?.entries[0].estimatedCostPartial).toBe(false);
    expect(result?.entries[0].invocations).toBe(REV_A_INVOCATIONS);
    expect(result?.entries[0].sessions).toBe(REV_A_SESSIONS);
  });

  it("marks the cost a FLOOR when one of the revision's sessions was never priced", async () => {
    const db = installDb();
    db.sessionDetail = sessionDetailRows([
      { artifactId: "sess-3", tokens: 1200, estimatedCost: 7 },
      { artifactId: "sess-5", tokens: 800, estimatedCost: null },
    ]) as never;

    const result = await loadVersionUsageForOrg(ORG, SLUG, [REV_A]);

    expect(result?.entries[0].estimatedCostUsd).toBe(7);
    expect(result?.entries[0].estimatedCostPartial).toBe(true);
    expect(result?.entries[0].totalTokens).toBe(2000);
    expect(result?.entries[0].totalTokensPartial).toBe(false);
  });

  it("publishes NOTHING MEASURED rather than a $0 the enrichment read never made", async () => {
    installDb();

    const result = await loadVersionUsageForOrg(ORG, SLUG, [REV_A]);

    expect(result?.entries[0].totalTokens).toBeNull();
    expect(result?.entries[0].estimatedCostUsd).toBeNull();
    expect(result?.entries[0].totalTokensPartial).toBe(false);
    expect(result?.entries[0].estimatedCostPartial).toBe(false);
    expect(result?.entries[0].invocations).toBe(REV_A_INVOCATIONS);
  });

  it("keeps a MEASURED $0 as a measurement, not as the unmeasured dash", async () => {
    const db = installDb();
    db.sessionDetail = sessionDetailRows([
      { artifactId: "sess-3", tokens: 700, estimatedCost: 0 },
      { artifactId: "sess-5", tokens: 700, estimatedCost: 0 },
    ]) as never;

    const result = await loadVersionUsageForOrg(ORG, SLUG, [REV_A]);

    expect(result?.entries[0].estimatedCostUsd).toBe(0);
    expect(result?.entries[0].estimatedCostPartial).toBe(false);
  });

  it("treats a row whose token columns were not read as a hole, never as NaN", async () => {
    const db = installDb();
    db.sessionDetail = {
      findMany: vi.fn((args: { select?: Record<string, unknown> }) => {
        if (args.select?.artifact) {
          return Promise.resolve([]);
        }
        return Promise.resolve([
          {
            artifactId: "sess-3",
            linesAdded: 0,
            linesRemoved: 0,
            estimatedCost: 7,
            inputTokens: BigInt(500),
            outputTokens: BigInt(200),
            cacheReadTokens: BigInt(200),
            cacheWriteTokens: BigInt(100),
            locSource: "git",
            repositoryFullName: null,
          },
          {
            artifactId: "sess-5",
            linesAdded: 0,
            linesRemoved: 0,
            estimatedCost: 5,
            locSource: "git",
            repositoryFullName: null,
          },
        ]);
      }),
    } as never;

    const result = await loadVersionUsageForOrg(ORG, SLUG, [REV_A]);

    expect(result?.entries[0].totalTokens).toBe(1000);
    expect(Number.isNaN(result?.entries[0].totalTokens)).toBe(false);
    expect(result?.entries[0].totalTokensPartial).toBe(true);
    expect(result?.entries[0].estimatedCostUsd).toBe(12);
    expect(result?.entries[0].estimatedCostPartial).toBe(false);
  });

  it("answers a revision nothing ran with the measured zeroes its counts report", async () => {
    installDb();

    const result = await loadVersionUsageForOrg(ORG, SLUG, [REV_UNUSED]);

    expect(result?.entries[0].invocations).toBe(0);
    expect(result?.entries[0].totalTokens).toBeNull();
    expect(result?.entries[0].estimatedCostUsd).toBeNull();
  });
});

type StoredRedactedRevision = { content: string; usageScopeHash: string };
