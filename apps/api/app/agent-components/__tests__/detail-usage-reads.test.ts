import {
  AgentComponentKind,
  Harness,
} from "@repo/api/src/types/agent-component";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  USAGE_WITHOUT_LIVE_INVENTORY_WHERE,
  type WhereClause,
} from "@/__tests__/support/agent-components/usage-lane-doubles";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
}));

import {
  detailOrphanUsageWhere,
  fetchDetailLiveInventoryUsage,
  fetchDetailUsageSeenBounds,
  usageNameIdentityWhere,
  usedOnlyUsageIdentityWhere,
} from "../detail-usage-reads";

describe("fetchDetailLiveInventoryUsage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns no rows without querying the database when there is no identity", async () => {
    const findMany = trackedDelegate([] as DetailUsageRow[]);
    const db = {
      agentComponentSessionUsage: { findMany },
    } as unknown as DetailUsageDb;

    const result = await fetchDetailLiveInventoryUsage(
      db,
      ORGANIZATION_ID,
      AgentComponentKind.Skill,
      null
    );

    expect(result).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("recovers hash-A usage after its linked inventory row moves to hash B", async () => {
    const findMany = trackedDelegate([MOVED_HASH_USAGE_ROW]);
    const db = {
      agentComponentSessionUsage: { findMany },
    } as unknown as DetailUsageDb;

    const result = await fetchDetailLiveInventoryUsage(
      db,
      ORGANIZATION_ID,
      AgentComponentKind.Skill,
      CONTENT_IDENTITY_A
    );

    expect(result).toEqual([MOVED_HASH_USAGE_ROW]);
    expect(findMany).toHaveBeenCalledOnce();
    const call = findMany.mock.calls[0]?.[0] as FindManyArgs | undefined;
    expect(call?.where).toEqual({
      agentComponent: { uninstalledAt: null },
      componentKind: AgentComponentKind.Skill,
      AND: [
        {
          OR: [
            { componentVersionHash: { in: [CONTENT_HASH_A] } },
            {
              definitionVersion: {
                definitionHash: DEFINITION_HASH_A,
              },
            },
          ],
        },
      ],
      session: {
        artifact: {
          organizationId: ORGANIZATION_ID,
        },
      },
    });
  });
});

describe("fetchDetailUsageSeenBounds", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ORs both org-scoped lanes for a content-hash route", async () => {
    const aggregate = trackedDelegate(EMPTY_BOUNDS);
    const db = {
      agentComponentSessionUsage: { aggregate },
    } as unknown as DetailUsageDb;

    await fetchDetailUsageSeenBounds(
      db,
      ORGANIZATION_ID,
      AgentComponentKind.Skill,
      COMPONENT_KEY,
      [COMPONENT_KEY],
      CONTENT_SCOPE_A
    );

    const call = aggregate.mock.calls[0]?.[0] as AggregateArgs | undefined;
    const lanes = call?.where.OR ?? [];
    expect(lanes).toHaveLength(2);
    for (const lane of lanes) {
      expect(lane.session).toEqual({
        artifact: { organizationId: ORGANIZATION_ID },
      });
      expect(lane.componentKind).toBe(AgentComponentKind.Skill);
    }
    expect(lanes[0]?.AND).toContainEqual(USAGE_WITHOUT_LIVE_INVENTORY_WHERE);
    expect(lanes[1]?.agentComponent).toEqual({ uninstalledAt: null });
  });

  it("keys BOTH lanes on the family's names on a name-level route", async () => {
    const aggregate = trackedDelegate(EMPTY_BOUNDS);
    const db = {
      agentComponentSessionUsage: { aggregate },
    } as unknown as DetailUsageDb;

    await fetchDetailUsageSeenBounds(
      db,
      ORGANIZATION_ID,
      AgentComponentKind.Skill,
      COMPONENT_KEY
    );

    const call = aggregate.mock.calls[0]?.[0] as AggregateArgs | undefined;
    expect(call?.where.OR).toHaveLength(2);
    expect(call?.where.OR[0]?.AND).toContainEqual(
      USAGE_WITHOUT_LIVE_INVENTORY_WHERE
    );
    expect(call?.where.OR[1]?.agentComponent).toEqual({ uninstalledAt: null });
  });

  it("omits the FK-linked lane when the route resolved no identity at all", async () => {
    const aggregate = trackedDelegate(EMPTY_BOUNDS);
    const db = {
      agentComponentSessionUsage: { aggregate },
    } as unknown as DetailUsageDb;

    await fetchDetailUsageSeenBounds(
      db,
      ORGANIZATION_ID,
      AgentComponentKind.Skill,
      ""
    );

    const call = aggregate.mock.calls[0]?.[0] as AggregateArgs | undefined;
    expect(call?.where.OR).toHaveLength(1);
  });
});

type AggregateArgs = {
  where: {
    OR: {
      AND?: unknown[];
      agentComponent?: unknown;
      componentKind?: string;
      session?: unknown;
    }[];
  };
};

const EMPTY_BOUNDS = {
  _min: { firstInvokedAt: null },
  _max: { lastInvokedAt: null },
};

type DetailUsageDb = Parameters<typeof fetchDetailLiveInventoryUsage>[0];
type DetailUsageRow = Awaited<
  ReturnType<typeof fetchDetailLiveInventoryUsage>
>[number];
type FindManyArgs = { where: WhereClause };

const ORGANIZATION_ID = "org-1";
const COMPONENT_KEY = "my-skill";
const CONTENT_HASH_A = "content-hash-a";
const DEFINITION_HASH_A = "definition-hash-a";
const CONTENT_SCOPE_A = {
  fingerprint: DEFINITION_HASH_A,
  contentHashes: [CONTENT_HASH_A],
};

const CONTENT_IDENTITY_A = usedOnlyUsageIdentityWhere("", [], CONTENT_SCOPE_A)
  .where as NonNullable<Parameters<typeof fetchDetailLiveInventoryUsage>[3]>;

const MOVED_HASH_USAGE_ROW = {
  agentSessionId: "session-that-used-hash-a",
  invocationCount: 7,
  harness: Harness.Claude,
  gitBranch: "",
  definitionVersionId: "definition-version-a",
  componentVersionHash: "hash-a",
  firstInvokedAt: new Date("2026-02-01T00:00:00.000Z"),
  lastInvokedAt: new Date("2026-02-09T00:00:00.000Z"),
} satisfies DetailUsageRow;

function trackedDelegate<T>(value: T) {
  return vi.fn(async (_args: unknown): Promise<T> => value);
}

describe("usageNameIdentityWhere", () => {
  it("matches the persisted fold, with no ILIKE anywhere in the predicate", () => {
    const where = usageNameIdentityWhere(["Reviewer"]);

    expect(where).toEqual({ componentKeyNormalized: { in: ["reviewer"] } });
    expect(JSON.stringify(where)).not.toContain("insensitive");
  });

  it("drops a name that folds to nothing instead of emitting `IN ('')`", () => {
    expect(usageNameIdentityWhere(["Reviewer", "  ", ""])).toEqual({
      componentKeyNormalized: { in: ["reviewer"] },
    });
    expect(usageNameIdentityWhere(["", "   "])).toEqual({
      componentKeyNormalized: { in: [] },
    });
  });

  it("folds and de-duplicates alias names that differ only by case or padding", () => {
    expect(
      usageNameIdentityWhere(["Reviewer", "  reviewer ", "alias"])
    ).toEqual({ componentKeyNormalized: { in: ["reviewer", "alias"] } });
  });
});

describe("detailOrphanUsageWhere", () => {
  it("carries the folded identity beside the lane and content predicates, all under AND", () => {
    const where = detailOrphanUsageWhere(
      ORGANIZATION_ID,
      "skill",
      COMPONENT_KEY,
      ["My-Skill"],
      CONTENT_SCOPE_A
    );

    expect(where.componentKind).toBe("skill");
    expect(where.AND).toEqual([
      USAGE_WITHOUT_LIVE_INVENTORY_WHERE,
      { componentKeyNormalized: { in: ["my-skill"] } },
      {
        OR: [
          { componentVersionHash: { in: [CONTENT_HASH_A] } },
          { definitionVersion: { definitionHash: DEFINITION_HASH_A } },
        ],
      },
    ]);
    expect(where).not.toHaveProperty("componentKey");
  });

  it("drops the identity predicate entirely for the orphan-only content-hash case", () => {
    const where = detailOrphanUsageWhere(
      ORGANIZATION_ID,
      "skill",
      "",
      [],
      CONTENT_SCOPE_A
    );

    expect(where.AND).toHaveLength(2);
    expect(JSON.stringify(where)).not.toContain("componentKeyNormalized");
  });
});
