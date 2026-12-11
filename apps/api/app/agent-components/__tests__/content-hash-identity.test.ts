import { describe, expect, it, vi } from "vitest";
import {
  resolveContentHashIdentity,
  resolveDetailIdentityScope,
} from "../content-hash-identity";

const ORG = "org-chi-1111";
const KIND = "subagent";
const FINGERPRINT = "a".repeat(64);
const SPOOFED_COARSE_HASH = "b".repeat(64);

type VersionRow = { componentKey: string | null; contentHash: string };

function makeDb(exactRows: VersionRow[], coarseRows: VersionRow[]) {
  const findMany = vi.fn((args: { where: Record<string, unknown> }) => {
    const where = args.where;
    if (where.definitionVersion) {
      return Promise.resolve(exactRows);
    }
    return Promise.resolve(coarseRows);
  });
  return {
    db: { agentComponentVersion: { findMany } } as never,
    findMany,
  };
}

describe("resolveContentHashIdentity (FEA-4335)", () => {
  it("resolves an exact definitionHash route WITHOUT unioning coarse-hash rows", async () => {
    const legitimate: VersionRow = {
      componentKey: "reviewer",
      contentHash: "c".repeat(64),
    };
    const spoofed: VersionRow = {
      componentKey: "attacker-injected",
      contentHash: FINGERPRINT,
    };
    const { db, findMany } = makeDb([legitimate], [spoofed]);

    const identity = await resolveContentHashIdentity(
      db,
      ORG,
      KIND,
      FINGERPRINT
    );

    expect(identity).not.toBeNull();
    expect(identity?.keys).toEqual(["reviewer"]);
    expect(identity?.keys).not.toContain("attacker-injected");
    expect(identity?.contentHashes).toEqual([legitimate.contentHash]);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it("falls back to the coarse contentHash match only when no exact match exists", async () => {
    const coarse: VersionRow = {
      componentKey: "legacy-tool",
      contentHash: SPOOFED_COARSE_HASH,
    };
    const { db, findMany } = makeDb([], [coarse]);

    const identity = await resolveContentHashIdentity(
      db,
      ORG,
      KIND,
      SPOOFED_COARSE_HASH
    );

    expect(identity?.keys).toEqual(["legacy-tool"]);
    expect(identity?.contentHashes).toEqual([SPOOFED_COARSE_HASH]);
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it("returns null when neither an exact nor a coarse row matches", async () => {
    const { db } = makeDb([], []);
    const identity = await resolveContentHashIdentity(
      db,
      ORG,
      KIND,
      FINGERPRINT
    );
    expect(identity).toBeNull();
  });

  it("returns the COMPLETE normalized key set when content is installed under multiple names", async () => {
    const rowA: VersionRow = {
      componentKey: "Reviewer",
      contentHash: "d".repeat(64),
    };
    const rowB: VersionRow = {
      componentKey: "code-review",
      contentHash: "d".repeat(64),
    };
    const { db } = makeDb([rowA, rowB], []);

    const identity = await resolveContentHashIdentity(
      db,
      ORG,
      KIND,
      FINGERPRINT
    );

    expect(new Set(identity?.keys)).toEqual(
      new Set(["reviewer", "code-review"])
    );
    expect(identity?.contentHashes).toEqual([rowA.contentHash]);
  });
});

describe("nameLevelInventoryWhere escaping (ISS-6757)", () => {
  const legacyScope = (key: string) =>
    resolveDetailIdentityScope(null as never, ORG, KIND, null, key);

  it("escapes LIKE metacharacters in a legacy name key", async () => {
    const scope = await legacyScope("mcp__closedloop__ping");

    expect(scope.inventoryWhere).toEqual({
      OR: [
        {
          componentKey: {
            equals: String.raw`mcp\_\_closedloop\_\_ping`,
            mode: "insensitive",
          },
        },
        {
          componentKey: null,
          name: {
            equals: String.raw`mcp\_\_closedloop\_\_ping`,
            mode: "insensitive",
          },
        },
      ],
    });
    expect(scope.key).toBe("mcp__closedloop__ping");
  });

  it("escapes `%` and the escape character itself", async () => {
    const scope = await legacyScope(String.raw`100%_a\b`);

    expect(scope.inventoryWhere).toMatchObject({
      OR: [
        {
          componentKey: {
            equals: String.raw`100\%\_a\\b`,
            mode: "insensitive",
          },
        },
        {},
      ],
    });
  });

  it("leaves a metacharacter-free key untouched", async () => {
    const scope = await legacyScope("code-review");

    expect(scope.inventoryWhere).toMatchObject({
      OR: [
        { componentKey: { equals: "code-review", mode: "insensitive" } },
        {},
      ],
    });
  });
});
