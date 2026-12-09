import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
}));

import {
  loadUsageGroupsForInventory,
  loadUsageGroupsLinkedElsewhere,
} from "../org-population";

const ORGANIZATION_ID = "org-iss-6756";
const CONTENT_SCOPE = { contentHashes: ["hash-a"], fingerprint: "hash-a" };

type Where = Record<string, unknown>;

function installGroupBy(): { groupBy: ReturnType<typeof vi.fn> } {
  const groupBy = vi.fn(() => Promise.resolve([]));
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback({ agentComponentSessionUsage: { groupBy } })
  );
  return { groupBy };
}

async function whereFor(
  contentScope: typeof CONTENT_SCOPE | null,
  searchFacet: { nameMatchedIdentities: []; search: string } | null
): Promise<Where> {
  const { groupBy } = installGroupBy();
  await loadUsageGroupsForInventory(
    { agentComponentSessionUsage: { groupBy } } as never,
    ORGANIZATION_ID,
    ["inv-1"],
    {},
    contentScope,
    undefined,
    searchFacet
  );
  return groupBy.mock.calls[0][0].where as Where;
}

describe("loadUsageGroupsForInventory — OR-owning predicates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps BOTH the search and the content predicate when both are supplied", async () => {
    const where = await whereFor(CONTENT_SCOPE, {
      nameMatchedIdentities: [],
      search: "create-feat",
    });

    expect(where.AND).toEqual([
      {
        OR: [
          { componentKey: { contains: "create-feat", mode: "insensitive" } },
        ],
      },
      {
        OR: [
          { componentVersionHash: { in: ["hash-a"] } },
          { definitionVersion: { definitionHash: "hash-a" } },
        ],
      },
    ]);
    expect(where).not.toHaveProperty("OR");
  });

  it("emits the search predicate flat when it is the only OR-owning arm", async () => {
    const where = await whereFor(null, {
      nameMatchedIdentities: [],
      search: "create-feat",
    });

    expect(where.OR).toEqual([
      { componentKey: { contains: "create-feat", mode: "insensitive" } },
    ]);
    expect(where).not.toHaveProperty("AND");
  });

  it("emits neither key when no OR-owning predicate applies", async () => {
    const where = await whereFor(null, null);

    expect(where).not.toHaveProperty("AND");
    expect(where).not.toHaveProperty("OR");
  });
});

describe("loadUsageGroupsLinkedElsewhere — identity spelling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("matches the persisted fold, with no raw-key ILIKE left in the predicate", async () => {
    const { groupBy } = installGroupBy();

    await loadUsageGroupsLinkedElsewhere(
      { agentComponentSessionUsage: { groupBy } } as never,
      ORGANIZATION_ID,
      "skill",
      ["Create-Feat"],
      ["inv-other"],
      CONTENT_SCOPE
    );

    const where = groupBy.mock.calls[0][0].where as Where;
    expect((where.AND as Where[]).at(0)).toEqual({
      componentKeyNormalized: { in: ["create-feat"] },
    });
    expect(JSON.stringify(where)).not.toContain("insensitive");
  });
});
