import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  loadChildUsageByPackId,
  loadDetailChildIdentityLookup,
} from "../plugin-child-usage";

const ORG = "org-prefilter-1111";

const CHILD_INVENTORY = [
  {
    id: "inv-skill",
    componentKind: AgentComponentKind.Skill,
    componentKey: "  Deploy  ",
    packId: "pack-a",
    uninstalledAt: null,
  },
  {
    id: "inv-command",
    componentKind: AgentComponentKind.Command,
    componentKey: "Ship-It",
    packId: "pack-a",
    uninstalledAt: null,
  },
];

const EXPECTED_PREFILTER = [
  {
    componentKind: AgentComponentKind.Skill,
    componentKeyNormalized: "deploy",
  },
  {
    componentKind: AgentComponentKind.Command,
    componentKeyNormalized: "ship-it",
  },
];

const EXPECTED_LIST_PREFILTER = [
  { agentComponentId: { in: ["inv-skill", "inv-command"] } },
  ...EXPECTED_PREFILTER,
];

function makeDb(): {
  db: Record<string, unknown>;
  usageFindMany: ReturnType<typeof vi.fn>;
} {
  const usageFindMany = vi.fn().mockResolvedValue([]);
  return {
    db: {
      agentComponent: { findMany: vi.fn().mockResolvedValue(CHILD_INVENTORY) },
      agentComponentSessionUsage: { findMany: usageFindMany },
    },
    usageFindMany,
  };
}

const UNINDEXABLE_PREDICATE_TOKENS = [
  "insensitive",
  "contains",
  '"componentKey"',
];

describe("child-usage identity prefilter is an indexed equality", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("emits indexed component-id and normalized-key arms from the list rollup", async () => {
    const { db, usageFindMany } = makeDb();

    await loadChildUsageByPackId(db as never, ["pack-a"], ORG);

    const arms = usageFindMany.mock.calls.flatMap(
      ([args]) => (args.where as { OR: unknown[] }).OR
    );
    expect(arms).toEqual(EXPECTED_LIST_PREFILTER);
    for (const token of UNINDEXABLE_PREDICATE_TOKENS) {
      expect(JSON.stringify(arms)).not.toContain(token);
    }
  });

  it("emits the same equalities for the detail lookup", async () => {
    const { db } = makeDb();

    const { identityPrefilter } = await loadDetailChildIdentityLookup(
      db as never,
      ["pack-a"],
      ORG
    );

    expect(identityPrefilter).toEqual(EXPECTED_PREFILTER);
    for (const token of UNINDEXABLE_PREDICATE_TOKENS) {
      expect(JSON.stringify(identityPrefilter)).not.toContain(token);
    }
  });

  it("skips an inventory child whose key folds to nothing", async () => {
    const usageFindMany = vi.fn().mockResolvedValue([]);
    const db = {
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([
          ...CHILD_INVENTORY,
          {
            id: "inv-blank",
            componentKind: AgentComponentKind.Mcp,
            componentKey: "   ",
            packId: "pack-a",
            uninstalledAt: null,
          },
        ]),
      },
      agentComponentSessionUsage: { findMany: usageFindMany },
    };

    await loadChildUsageByPackId(db as never, ["pack-a"], ORG);

    const arms = usageFindMany.mock.calls.flatMap(
      (call) => (call[0] as { where: { OR: unknown[] } }).where.OR
    ) as Array<{
      componentKeyNormalized?: string;
      agentComponentId?: { in: string[] };
    }>;
    expect(arms).toEqual([
      {
        agentComponentId: {
          in: ["inv-skill", "inv-command", "inv-blank"],
        },
      },
      ...EXPECTED_PREFILTER,
    ]);
    expect(arms.some((arm) => arm.componentKeyNormalized === "")).toBe(false);
  });
});
