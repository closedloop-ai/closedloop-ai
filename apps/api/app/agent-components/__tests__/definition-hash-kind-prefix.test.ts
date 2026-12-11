import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  Prisma: {},
  withDb: vi.fn(),
}));

import {
  inventoryVersionIdentityKey,
  resolveInventoryDefinitionHashes,
} from "../definition-hash-resolution";

const ORG = "org-1";

type FindManyArgs = {
  where: {
    organizationId: string;
    componentKind?: { in: string[] };
    contentHash: { in: string[] };
  };
};

type VersionRow = {
  componentKind: string;
  componentKey: string | null;
  contentHash: string;
  definitionVersion: { definitionHash: string } | null;
};

function makeFakeDb(rows: readonly VersionRow[]) {
  const findMany = vi.fn((args: FindManyArgs) => {
    const kinds = args.where.componentKind?.in;
    return Promise.resolve(
      rows.filter(
        (row) =>
          args.where.contentHash.in.includes(row.contentHash) &&
          (kinds === undefined || kinds.includes(row.componentKind))
      )
    );
  });
  return {
    db: {
      agentComponentVersion: { findMany },
    } as unknown as Parameters<typeof resolveInventoryDefinitionHashes>[0],
    findMany,
  };
}

const SKILL_ROW: VersionRow = {
  componentKind: "skill",
  componentKey: "review",
  contentHash: "hash-a",
  definitionVersion: { definitionHash: "def-skill" },
};

const COMMAND_ROW: VersionRow = {
  componentKind: "command",
  componentKey: "review",
  contentHash: "hash-a",
  definitionVersion: { definitionHash: "def-command" },
};

describe("resolveInventoryDefinitionHashes index prefix (ISS-7273)", () => {
  it("names the distinct kinds so the read seeks the (org, kind, content_hash) index", async () => {
    const { db, findMany } = makeFakeDb([SKILL_ROW, COMMAND_ROW]);

    await resolveInventoryDefinitionHashes(db, ORG, [
      { componentKind: "skill", componentKey: "review", contentHash: "hash-a" },
      { componentKind: "skill", componentKey: "lint", contentHash: "hash-b" },
    ]);

    expect(findMany).toHaveBeenCalledTimes(1);
    const where = emittedWhere(findMany);
    expect(where.organizationId).toBe(ORG);
    expect(where.componentKind).toEqual({ in: ["skill"] });
    expect([...where.contentHash.in].sort()).toEqual(["hash-a", "hash-b"]);
  });

  it("keeps every kind an identity asked for, so the narrowing changes no answer", async () => {
    const { db, findMany } = makeFakeDb([SKILL_ROW, COMMAND_ROW]);

    const { byIdentity } = await resolveInventoryDefinitionHashes(db, ORG, [
      { componentKind: "skill", componentKey: "review", contentHash: "hash-a" },
      {
        componentKind: "command",
        componentKey: "review",
        contentHash: "hash-a",
      },
    ]);

    const where = emittedWhere(findMany);
    expect([...(where.componentKind?.in ?? [])].sort()).toEqual([
      "command",
      "skill",
    ]);
    expect(
      byIdentity.get(inventoryVersionIdentityKey("skill", "review", "hash-a"))
    ).toBe("def-skill");
    expect(
      byIdentity.get(inventoryVersionIdentityKey("command", "review", "hash-a"))
    ).toBe("def-command");
  });

  it("draws the kind list only from identities that carry a content hash", async () => {
    const { db, findMany } = makeFakeDb([SKILL_ROW]);

    await resolveInventoryDefinitionHashes(db, ORG, [
      { componentKind: "skill", componentKey: "review", contentHash: "hash-a" },
      { componentKind: "hook", componentKey: "pre-commit", contentHash: null },
    ]);

    const where = emittedWhere(findMany);
    expect(where.componentKind).toEqual({ in: ["skill"] });
  });

  it("issues no read at all when no identity carries a content hash", async () => {
    const { db, findMany } = makeFakeDb([SKILL_ROW]);

    const { byIdentity } = await resolveInventoryDefinitionHashes(db, ORG, [
      { componentKind: "hook", componentKey: "pre-commit", contentHash: null },
    ]);

    expect(findMany).not.toHaveBeenCalled();
    expect(byIdentity.size).toBe(0);
  });
});

function emittedWhere(findMany: ReturnType<typeof makeFakeDb>["findMany"]) {
  const [call] = findMany.mock.calls;
  if (!call) {
    throw new Error("resolveInventoryDefinitionHashes issued no read");
  }
  return call[0].where;
}
