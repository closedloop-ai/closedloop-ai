import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import {
  encodeComponentSlug,
  normalizeComponentKey,
} from "@repo/api/src/types/agent-component-analytics";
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
  orgWideInventoryReads,
  orphanUsageFindManyCalls,
} from "@/__tests__/support/agent-components/usage-lane-doubles";
import { loadUsageGroupsLinkedElsewhere } from "../org-population";
import { agentComponentsService } from "../service";

const ORGANIZATION_ID = "org-iss-5363";
const SKILL_KEY = "create-feat";
const SKILL_SLUG = encodeComponentSlug(
  AgentComponentKind.Skill,
  SKILL_KEY,
  null
);
const OTHER_KEY = "unrelated-skill";
const PLUGIN_KEY = "some-pack";
const CHILD_KEY = "gstack-nav";
const SEEN_AT = new Date("2026-08-01T00:00:00.000Z");

type UsageRow = {
  id: string;
  agentComponentId: string | null;
  agentSessionId: string;
  componentKind: string;
  componentKey: string;
  componentKeyNormalized: string;
  invocationCount: number;
  errorCount: number;
  gitBranch: string;
  harness: string | null;
  componentVersionHash: string | null;
  definitionVersionId: string | null;
  lastInvokedAt: Date | null;
};

type InventoryRow = {
  id: string;
  componentKind: string;
  componentKey: string | null;
  name: string | null;
  packId?: string | null;
  uninstalledAt?: Date | null;
};

type Fixture = {
  inventory: InventoryRow[];
  usage: UsageRow[];
};

type Filter = Record<string, unknown>;

function lower(value: unknown): unknown {
  return typeof value === "string" ? value.toLowerCase() : value;
}

function matchesFieldFilter(actual: unknown, filter: unknown): boolean {
  if (filter === null || typeof filter !== "object") {
    return actual === filter;
  }
  const spec = filter as Filter;
  const insensitive = spec.mode === "insensitive";
  const normalize = (value: unknown) => (insensitive ? lower(value) : value);
  if ("equals" in spec && normalize(actual) !== normalize(spec.equals)) {
    return false;
  }
  if (
    "in" in spec &&
    !(spec.in as unknown[]).map(normalize).includes(normalize(actual))
  ) {
    return false;
  }
  if (
    "notIn" in spec &&
    (spec.notIn as unknown[]).map(normalize).includes(normalize(actual))
  ) {
    return false;
  }
  if ("not" in spec && !matchesNot(actual, spec.not)) {
    return false;
  }
  return true;
}

function matchesNot(actual: unknown, not: unknown): boolean {
  if (not === null) {
    return actual !== null;
  }
  return !matchesFieldFilter(actual, not);
}

function matchesWhere(
  row: Record<string, unknown>,
  where: Filter | undefined,
  orgScopeKeys: readonly string[]
): boolean {
  if (!where) {
    return true;
  }
  for (const [field, filter] of Object.entries(where)) {
    if (USAGE_RELATION_KEYS.includes(field)) {
      const related = row[field];
      if (
        !(
          related &&
          matchesWhere(
            related as Record<string, unknown>,
            filter as Filter,
            orgScopeKeys
          )
        )
      ) {
        return false;
      }
      continue;
    }
    if (field === "OR") {
      if (
        !(filter as Filter[]).some((arm) =>
          matchesWhere(row, arm, orgScopeKeys)
        )
      ) {
        return false;
      }
      continue;
    }
    if (field === "AND") {
      if (
        !(filter as Filter[]).every((arm) =>
          matchesWhere(row, arm, orgScopeKeys)
        )
      ) {
        return false;
      }
      continue;
    }
    if (orgScopeKeys.includes(field)) {
      continue;
    }
    if (!(field in row)) {
      throw new Error(`double does not model predicate on "${field}"`);
    }
    if (!matchesFieldFilter(row[field], filter)) {
      return false;
    }
  }
  return true;
}

const USAGE_ORG_SCOPE_KEYS = ["session"];
const USAGE_RELATION_KEYS = ["agentComponent"];
const INVENTORY_ORG_SCOPE_KEYS = ["organizationId"];

function groupUsageRows(rows: UsageRow[], by: string[]) {
  const buckets = new Map<string, { key: Filter; rows: UsageRow[] }>();
  for (const row of rows) {
    const asRecord = row as unknown as Record<string, unknown>;
    const keyFields: Filter = {};
    for (const field of by) {
      keyFields[field] = asRecord[field];
    }
    const bucketKey = JSON.stringify(by.map((field) => asRecord[field]));
    const existing = buckets.get(bucketKey);
    if (existing) {
      existing.rows.push(row);
    } else {
      buckets.set(bucketKey, { key: keyFields, rows: [row] });
    }
  }
  return [...buckets.values()].map(({ key, rows: bucketRows }) => ({
    ...key,
    _sum: {
      invocationCount: bucketRows.reduce((n, r) => n + r.invocationCount, 0),
      errorCount: bucketRows.reduce((n, r) => n + r.errorCount, 0),
    },
    _max: {
      lastInvokedAt: bucketRows.reduce<Date | null>(
        (max, r) =>
          r.lastInvokedAt && (!max || r.lastInvokedAt > max)
            ? r.lastInvokedAt
            : max,
        null
      ),
    },
    _min: { firstInvokedAt: null },
  }));
}

function toDetailInventoryRow(row: InventoryRow) {
  return {
    packId: null,
    uninstalledAt: null,
    ...row,
    computeTargetId: "ct-1",
    externalComponentId: `ext-${row.id}`,
    harness: "claude",
    sourceUrl: null,
    installPath: null,
    scope: null,
    projectPath: null,
    description: null,
    metadata: null,
    content: null,
    contentHash: null,
    resolvedState: "resolved",
    variantsTruncated: false,
    variantsTruncatedReason: null,
    firstSeenAt: SEEN_AT,
    lastSeenAt: SEEN_AT,
    computeTarget: { id: "ct-1", userId: "user-1" },
  };
}

function buildReconciliationDb(fixture: Fixture) {
  const inventoryById = new Map(
    fixture.inventory.map((row) => [
      row.id,
      { packId: null, uninstalledAt: null, ...row } as Record<string, unknown>,
    ])
  );
  const asUsageRecord = (row: UsageRow): Record<string, unknown> => ({
    ...row,
    agentComponent: row.agentComponentId
      ? (inventoryById.get(row.agentComponentId) ?? null)
      : null,
  });
  const matchingUsage = (where: Filter | undefined) =>
    fixture.usage.filter((row) =>
      matchesWhere(asUsageRecord(row), where, USAGE_ORG_SCOPE_KEYS)
    );
  const usageGroupBy = vi.fn((args: { by: string[]; where?: Filter }) =>
    Promise.resolve(groupUsageRows(matchingUsage(args.where), args.by))
  );
  const usageFindMany = vi.fn((args: { where?: Filter }) =>
    Promise.resolve(matchingUsage(args.where))
  );
  const inventoryFindMany = vi.fn((args: { where?: Filter }) =>
    Promise.resolve(
      fixture.inventory
        .filter((row) =>
          matchesWhere(
            { packId: null, uninstalledAt: null, ...row } as unknown as Record<
              string,
              unknown
            >,
            args.where,
            INVENTORY_ORG_SCOPE_KEYS
          )
        )
        .map(toDetailInventoryRow)
    )
  );
  const empty = () => vi.fn(() => Promise.resolve([]));
  const inventoryGroupBy = vi.fn(() => Promise.resolve([]));
  return {
    usageGroupBy,
    usageFindMany,
    inventoryFindMany,
    inventoryGroupBy,
    db: {
      agentComponent: {
        findMany: inventoryFindMany,
        groupBy: inventoryGroupBy,
      },
      agentComponentSessionUsage: {
        groupBy: usageGroupBy,
        findMany: usageFindMany,
      },
      agentComponentVersion: { findMany: empty() },
      definitionVersion: { findMany: empty() },
      sessionDetail: { findMany: empty() },
      agentComponentInvocation: { findMany: empty(), groupBy: empty() },
      artifactLink: { findMany: empty() },
      computeTarget: { findMany: empty() },
      user: { findMany: empty() },
    },
  };
}

function installDb(fixture: Fixture) {
  const built = buildReconciliationDb(fixture);
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(built.db)
  );
  mocks.withDb.tx.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(built.db)
  );
  return built;
}

function usageRow(
  overrides: Partial<Omit<UsageRow, "componentKeyNormalized">> & { id: string }
): UsageRow {
  const row = {
    agentComponentId: null,
    agentSessionId: `session-${overrides.id}`,
    componentKind: AgentComponentKind.Skill,
    componentKey: SKILL_KEY,
    invocationCount: 1,
    errorCount: 0,
    gitBranch: "",
    harness: "claude",
    componentVersionHash: null,
    definitionVersionId: null,
    lastInvokedAt: SEEN_AT,
    ...overrides,
  };
  return {
    ...row,
    componentKeyNormalized: normalizeComponentKey(row.componentKey),
  };
}

function elsewhereLinkedFixture(): Fixture {
  return {
    inventory: [
      {
        id: "inv-create-feat",
        componentKind: AgentComponentKind.Skill,
        componentKey: SKILL_KEY,
        name: SKILL_KEY,
      },
      {
        id: "inv-other",
        componentKind: AgentComponentKind.Skill,
        componentKey: OTHER_KEY,
        name: OTHER_KEY,
      },
    ],
    usage: [
      usageRow({
        id: "u1",
        agentComponentId: "inv-other",
        agentSessionId: "session-a",
        invocationCount: 7,
      }),
      usageRow({
        id: "u2",
        agentComponentId: "inv-other",
        agentSessionId: "session-b",
        invocationCount: 5,
      }),
    ],
  };
}

function tombstonedFkFixture(): Fixture {
  return {
    inventory: [
      {
        id: "inv-create-feat",
        componentKind: AgentComponentKind.Skill,
        componentKey: SKILL_KEY,
        name: SKILL_KEY,
      },
      {
        id: "inv-create-feat-dead",
        componentKind: AgentComponentKind.Skill,
        componentKey: SKILL_KEY,
        name: SKILL_KEY,
        uninstalledAt: SEEN_AT,
      },
    ],
    usage: [
      usageRow({
        id: "u1",
        agentComponentId: "inv-create-feat",
        agentSessionId: "session-a",
        invocationCount: 3,
      }),
      usageRow({
        id: "u2",
        agentComponentId: "inv-create-feat-dead",
        agentSessionId: "session-b",
        invocationCount: 9,
      }),
    ],
  };
}

function pluginTombstonedChildFixture(): Fixture {
  return {
    inventory: [
      {
        id: "inv-plugin",
        componentKind: AgentComponentKind.Plugin,
        componentKey: PLUGIN_KEY,
        name: PLUGIN_KEY,
      },
      {
        id: "inv-child-live",
        componentKind: AgentComponentKind.Skill,
        componentKey: CHILD_KEY,
        name: CHILD_KEY,
        packId: PLUGIN_KEY,
      },
      {
        id: "inv-child-dead",
        componentKind: AgentComponentKind.Skill,
        componentKey: CHILD_KEY,
        name: CHILD_KEY,
        packId: PLUGIN_KEY,
        uninstalledAt: SEEN_AT,
      },
    ],
    usage: [
      usageRow({
        id: "u-child-live",
        agentComponentId: "inv-child-live",
        agentSessionId: "session-child-live",
        componentKey: CHILD_KEY,
        invocationCount: 4,
      }),
      usageRow({
        id: "u-child-dead",
        agentComponentId: "inv-child-dead",
        agentSessionId: "session-child-dead",
        componentKey: CHILD_KEY,
        invocationCount: 5,
      }),
    ],
  };
}

async function listUsageForKey(componentKey: string) {
  const list = await agentComponentsService.listForOrg(
    ORGANIZATION_ID,
    LIST_QUERY
  );
  const row = list.items.find(
    (item) => item.name.toLowerCase() === componentKey.toLowerCase()
  );
  return row ? { invocations: row.invocations, sessions: row.sessions } : null;
}

const LIST_QUERY = { limit: 200, offset: 0 } as Parameters<
  typeof agentComponentsService.listForOrg
>[1];

describe("ISS-5363 — detail/list invocation reconciliation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByArtifactIds.mockResolvedValue([]);
  });

  it("reports the same invocations and sessions the list credits, for usage FK-linked to another family", async () => {
    const fixture = elsewhereLinkedFixture();
    installDb(fixture);

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SKILL_SLUG
    );
    const list = await listUsageForKey(SKILL_KEY);

    expect(list).not.toBeNull();
    expect(detail?.invocations).toBe(list?.invocations);
    expect(detail?.sessions).toBe(list?.sessions);
    expect(list?.invocations).toBe(12);
    expect(detail?.invocations).toBe(12);
    expect(detail?.sessions).toBe(2);
  });

  it("does not double-count usage FK-linked to this family's own inventory row", async () => {
    const fixture = elsewhereLinkedFixture();
    fixture.usage.push(
      usageRow({
        id: "u3",
        agentComponentId: "inv-create-feat",
        agentSessionId: "session-c",
        invocationCount: 4,
      })
    );
    installDb(fixture);

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SKILL_SLUG
    );

    expect(detail?.invocations).toBe(
      (await listUsageForKey(SKILL_KEY))?.invocations
    );
    expect(detail?.invocations).toBe(16);
    expect(detail?.sessions).toBe(3);
  });

  it("counts usage FK-linked to a TOMBSTONED inventory row, once, on both surfaces (ISS-6180)", async () => {
    installDb(tombstonedFkFixture());

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SKILL_SLUG
    );
    const list = await listUsageForKey(SKILL_KEY);

    expect(list).not.toBeNull();
    expect(detail?.invocations).toBe(list?.invocations);
    expect(detail?.sessions).toBe(list?.sessions);
    expect(list?.invocations).toBe(12);
    expect(detail?.sessions).toBe(2);
  });

  it("still excludes usage belonging to another family that is FK-linked here", async () => {
    const fixture = elsewhereLinkedFixture();
    fixture.usage.push(
      usageRow({
        id: "u4",
        agentComponentId: "inv-create-feat",
        agentSessionId: "session-d",
        componentKey: OTHER_KEY,
        invocationCount: 99,
      })
    );
    installDb(fixture);

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SKILL_SLUG
    );

    expect(detail?.invocations).toBe(
      (await listUsageForKey(SKILL_KEY))?.invocations
    );
    expect(detail?.invocations).toBe(12);
  });

  it("reports a plugin with no resolvable children as the same 0 the list reports", async () => {
    installDb({
      inventory: [
        {
          id: "inv-plugin",
          componentKind: AgentComponentKind.Plugin,
          componentKey: PLUGIN_KEY,
          name: PLUGIN_KEY,
        },
      ],
      usage: [],
    });

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Plugin, PLUGIN_KEY, null)
    );
    const list = await listUsageForKey(PLUGIN_KEY);

    expect(detail).not.toBeNull();
    expect(list).not.toBeNull();
    expect(detail?.invocations).toBe(list?.invocations);
    expect(detail?.sessions).toBe(list?.sessions);
    expect(detail?.invocations).toBe(0);
    expect(detail?.sessions).toBe(0);
  });

  it("keeps a tombstoned child out of its plugin's rollup when a LIVE sibling shares its identity (ISS-6180, davetho)", async () => {
    installDb(pluginTombstonedChildFixture());

    const pluginDetail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Plugin, PLUGIN_KEY, null)
    );
    const pluginList = await listUsageForKey(PLUGIN_KEY);
    const childList = await listUsageForKey(CHILD_KEY);

    expect(pluginList).not.toBeNull();
    expect(childList).not.toBeNull();
    expect(pluginList?.invocations).toBe(4);
    expect(pluginList?.sessions).toBe(1);
    expect(pluginDetail?.invocations).toBe(4);
    expect(pluginDetail?.sessions).toBe(1);
    expect(pluginDetail?.invocations).toBe(pluginList?.invocations);
    expect(pluginDetail?.sessions).toBe(pluginList?.sessions);
    expect(childList?.invocations).toBe(9);
    expect(childList?.sessions).toBe(2);
  });

  it("reports a REAL zero as 0, not as the unavailable dash", async () => {
    installDb({
      inventory: [
        {
          id: "inv-create-feat",
          componentKind: AgentComponentKind.Skill,
          componentKey: SKILL_KEY,
          name: SKILL_KEY,
        },
      ],
      usage: [],
    });

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SKILL_SLUG
    );

    expect(detail?.invocations).toBe(
      (await listUsageForKey(SKILL_KEY))?.invocations
    );
    expect(detail?.invocations).toBe(0);
    expect(detail?.sessions).toBe(0);
  });

  it("counts usage FK-linked to a tombstoned inventory row on BOTH surfaces (ISS-6180)", async () => {
    const fixture = elsewhereLinkedFixture();
    fixture.inventory.push({
      id: "inv-tombstoned",
      componentKind: AgentComponentKind.Skill,
      componentKey: OTHER_KEY,
      name: OTHER_KEY,
      uninstalledAt: SEEN_AT,
    });
    fixture.usage.push(
      usageRow({
        id: "u5",
        agentComponentId: "inv-tombstoned",
        agentSessionId: "session-e",
        invocationCount: 50,
      })
    );
    installDb(fixture);

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SKILL_SLUG
    );
    const list = await listUsageForKey(SKILL_KEY);

    expect(detail?.invocations).toBe(list?.invocations);
    expect(detail?.invocations).toBe(62);
    expect(detail?.sessions).toBe(3);
  });
});

describe("loadUsageGroupsLinkedElsewhere — content-scoped identity bound", () => {
  it("keeps the name predicate when a content scope is also applied", async () => {
    const rows: UsageRow[] = [
      usageRow({
        id: "match",
        agentComponentId: "inv-other",
        agentSessionId: "session-match",
        componentVersionHash: "hash-a",
        invocationCount: 3,
      }),
      usageRow({
        id: "wrong-name",
        agentComponentId: "inv-other",
        agentSessionId: "session-wrong-name",
        componentKey: OTHER_KEY,
        componentVersionHash: "hash-a",
        invocationCount: 99,
      }),
    ];
    const groupBy = vi.fn((args: { by: string[]; where?: Filter }) =>
      Promise.resolve(
        groupUsageRows(
          rows.filter((row) =>
            matchesWhere(
              row as unknown as Record<string, unknown>,
              args.where,
              [...USAGE_ORG_SCOPE_KEYS, "definitionVersion"]
            )
          ),
          args.by
        )
      )
    );
    const db = {
      agentComponentSessionUsage: { groupBy },
      definitionVersion: { findMany: vi.fn(() => Promise.resolve([])) },
    };

    const groups = await loadUsageGroupsLinkedElsewhere(
      db as never,
      ORGANIZATION_ID,
      AgentComponentKind.Skill,
      [SKILL_KEY],
      ["inv-other"],
      { fingerprint: "hash-a", contentHashes: ["hash-a"] }
    );

    expect(groups.map((group) => group.agentSessionId)).toEqual([
      "session-match",
    ]);
  });
});

function installSnapshotDb(fixture: Fixture) {
  const pooled = buildReconciliationDb(fixture);
  const tx = buildReconciliationDb(fixture);
  const capturedTxOptions: { isolationLevel?: string; timeout?: number }[] = [];
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(pooled.db)
  );
  mocks.withDb.tx.mockImplementation(
    (
      callback: (client: unknown) => unknown,
      options?: { isolationLevel?: string; timeout?: number }
    ) => {
      capturedTxOptions.push(options ?? {});
      return callback(tx.db);
    }
  );
  return { pooled, tx, capturedTxOptions };
}

function installSkewedDb(pooledFixture: Fixture, txFixture: Fixture) {
  const pooled = buildReconciliationDb(pooledFixture);
  const tx = buildReconciliationDb(txFixture);
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(pooled.db)
  );
  mocks.withDb.tx.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(tx.db)
  );
  return { pooled, tx };
}

function tombstoneBoundaryFixture(deadRowUninstalledAt: Date | null): Fixture {
  return {
    inventory: [
      {
        id: "inv-create-feat",
        componentKind: AgentComponentKind.Skill,
        componentKey: SKILL_KEY,
        name: SKILL_KEY,
      },
      {
        id: "inv-create-feat-second",
        componentKind: AgentComponentKind.Skill,
        componentKey: SKILL_KEY,
        name: SKILL_KEY,
        uninstalledAt: deadRowUninstalledAt,
      },
    ],
    usage: [
      usageRow({
        id: "u1",
        agentComponentId: "inv-create-feat",
        agentSessionId: "session-a",
        invocationCount: 3,
      }),
      usageRow({
        id: "u2",
        agentComponentId: "inv-create-feat-second",
        agentSessionId: "session-b",
        invocationCount: 9,
      }),
    ],
  };
}

const REPEATABLE_READ = "RepeatableRead";
const EXPECTED_SNAPSHOT_TX_TIMEOUT_MS = 30_000;

describe("getDetailForOrg — consistent usage snapshot (ISS-4669 / ISS-5363)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByArtifactIds.mockResolvedValue([]);
  });

  it("reads all three usage lanes on the SAME transaction client, not the pooled connection", async () => {
    const { pooled, tx } = installSnapshotDb(elsewhereLinkedFixture());

    await agentComponentsService.getDetailForOrg(ORGANIZATION_ID, SKILL_SLUG);

    expect(tx.usageGroupBy).toHaveBeenCalledTimes(2);
    expect(orphanUsageFindManyCalls(tx.usageFindMany)).toHaveLength(1);
    expect(pooled.usageGroupBy).not.toHaveBeenCalled();
    expect(orphanUsageFindManyCalls(pooled.usageFindMany)).toHaveLength(0);
  });

  it("reads the LIVE-INVENTORY BOUND in the same snapshot as the usage lanes (ISS-6180, davetho)", async () => {
    const { pooled, tx } = installSnapshotDb(elsewhereLinkedFixture());

    await agentComponentsService.getDetailForOrg(ORGANIZATION_ID, SKILL_SLUG);

    expect(orgWideInventoryReads(tx.inventoryFindMany)).not.toHaveLength(0);
    expect(orgWideInventoryReads(pooled.inventoryFindMany)).toHaveLength(0);
  });

  it("counts a component once when a TOMBSTONE commits between the two reads (ISS-6180, davetho)", async () => {
    installSkewedDb(
      tombstoneBoundaryFixture(null),
      tombstoneBoundaryFixture(SEEN_AT)
    );

    const list = await listUsageForKey(SKILL_KEY);

    expect(list?.invocations).toBe(12);
    expect(list?.sessions).toBe(2);
  });

  it("counts a component once when a RESTORE commits between the two reads (ISS-6180, davetho)", async () => {
    installSkewedDb(
      tombstoneBoundaryFixture(SEEN_AT),
      tombstoneBoundaryFixture(null)
    );

    const list = await listUsageForKey(SKILL_KEY);

    expect(list?.invocations).toBe(12);
    expect(list?.sessions).toBe(2);
  });

  it("counts the DETAIL once when a TOMBSTONE commits between the two reads (ISS-6180, davetho re-review)", async () => {
    installSkewedDb(
      tombstoneBoundaryFixture(null),
      tombstoneBoundaryFixture(SEEN_AT)
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SKILL_SLUG
    );

    expect(detail?.invocations).toBe(12);
    expect(detail?.sessions).toBe(2);
  });

  it("opens the usage-read transaction at RepeatableRead isolation with a raised timeout", async () => {
    const { capturedTxOptions } = installSnapshotDb(elsewhereLinkedFixture());

    await agentComponentsService.getDetailForOrg(ORGANIZATION_ID, SKILL_SLUG);

    expect(capturedTxOptions).toHaveLength(1);
    expect(capturedTxOptions[0]?.isolationLevel).toBe(REPEATABLE_READ);
    expect(capturedTxOptions[0]?.timeout).toBe(EXPECTED_SNAPSHOT_TX_TIMEOUT_MS);
    expect(REPEATABLE_READ).toBe(
      mocks.Prisma.TransactionIsolationLevel.RepeatableRead
    );
  });
});
