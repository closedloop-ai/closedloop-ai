import {
  AgentComponentKind,
  PLUGIN_CHILD_KINDS,
} from "@repo/api/src/types/agent-component";
import { normalizeComponentKey } from "@repo/api/src/types/agent-component-analytics";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  emitPackIdentity,
  loadChildUsageByPackId,
  loadPluginChildUsage,
  pluginPackCandidates,
  sumPluginChildUsage,
  usageWithoutTombstonedInventoryWhere,
} from "../plugin-child-usage";

const ORG = "org-1";

const FORMER_CHILD_USAGE_CAP = 20_000;

type ChildInvRow = {
  id?: string;
  componentKind: string;
  componentKey: string | null;
  packId: string | null;
  uninstalledAt?: Date | null;
};

type ChildUsageRow = {
  id?: string;
  agentSessionId: string;
  agentComponentId?: string | null;
  componentKind: string;
  componentKey: string;
  invocationCount: number;
  errorCount: number;
  lastInvokedAt: Date | null;
};

type UsageIdentityOr = {
  componentKind: string;
  componentKeyNormalized: string;
};

type UsageComponentIdOr = {
  agentComponentId: { in: string[] };
};

type UsageOr = Array<UsageIdentityOr | UsageComponentIdOr>;

type UsageAnd = Array<{
  OR?: Array<{
    agentComponentId?: null;
    agentComponent?: { uninstalledAt: Date | null };
  }>;
}>;

function matchesFkLivenessArm(
  row: ChildUsageRow,
  arm: {
    agentComponentId?: null;
    agentComponent?: { uninstalledAt: Date | null };
  },
  inventoryById: Map<string, ChildInvRow>
): boolean {
  if ("agentComponentId" in arm) {
    return (row.agentComponentId ?? null) === null;
  }
  if (arm.agentComponent) {
    const target = row.agentComponentId
      ? inventoryById.get(row.agentComponentId)
      : undefined;
    return target !== undefined && (target.uninstalledAt ?? null) === null;
  }
  throw new Error(`double does not model usage AND arm ${JSON.stringify(arm)}`);
}

function applyUsageQuery(
  rows: ChildUsageRow[],
  inventoryById: Map<string, ChildInvRow>,
  args?: {
    where?: { OR?: UsageOr; AND?: UsageAnd };
    take?: number;
  }
): ChildUsageRow[] {
  const or = args?.where?.OR;
  let matched = rows;
  if (or) {
    matched = rows.filter((r) =>
      or.some((o) => {
        if ("agentComponentId" in o) {
          return o.agentComponentId.in.includes(r.agentComponentId ?? "");
        }
        return (
          o.componentKind === r.componentKind &&
          normalizeComponentKey(r.componentKey) === o.componentKeyNormalized
        );
      })
    );
  }
  for (const clause of args?.where?.AND ?? []) {
    const arms = clause.OR ?? [];
    matched = matched.filter((r) =>
      arms.some((arm) => matchesFkLivenessArm(r, arm, inventoryById))
    );
  }
  const ordered = [...matched].sort((a, b) => {
    const at = a.lastInvokedAt?.getTime() ?? -1;
    const bt = b.lastInvokedAt?.getTime() ?? -1;
    if (at !== bt) {
      return bt - at;
    }
    return (a.id ?? "").localeCompare(b.id ?? "");
  });
  return typeof args?.take === "number" ? ordered.slice(0, args.take) : ordered;
}

function makeDb(
  childInventory: ChildInvRow[],
  childUsage: ChildUsageRow[]
): {
  db: Record<string, unknown>;
  usageFindMany: ReturnType<typeof vi.fn>;
  inventoryFindMany: ReturnType<typeof vi.fn>;
} {
  const inventoryRows = childInventory.map((row, index) => ({
    ...row,
    id: row.id ?? `inventory-${index}`,
  }));
  const inventoryFindMany = vi.fn(
    (args?: {
      where?: { packId?: { in?: string[] }; uninstalledAt?: Date | null };
    }) => {
      const packFilter = args?.where?.packId?.in;
      let rows = packFilter
        ? inventoryRows.filter((r) => r.packId && packFilter.includes(r.packId))
        : inventoryRows;
      if (args?.where && "uninstalledAt" in args.where) {
        rows = rows.filter(
          (r) => (r.uninstalledAt ?? null) === args.where?.uninstalledAt
        );
      }
      return Promise.resolve(rows);
    }
  );
  const inventoryById = new Map(
    inventoryRows.map((row) => [row.id, row] as const)
  );
  const usageWithIds = childUsage.map((row, index) => ({
    id: `child-usage-${index}`,
    ...row,
  }));
  const usageFindMany = vi.fn(
    (args?: { where?: { OR?: UsageOr; AND?: UsageAnd }; take?: number }) =>
      Promise.resolve(applyUsageQuery(usageWithIds, inventoryById, args))
  );
  const db = {
    agentComponent: { findMany: inventoryFindMany },
    agentComponentSessionUsage: { findMany: usageFindMany },
  };
  return { db, usageFindMany, inventoryFindMany };
}

function emittedPrefilterArms(usageFindMany: ReturnType<typeof vi.fn>) {
  return usageFindMany.mock.calls.flatMap(
    (call) =>
      (call[0] as { where?: { OR?: UsageOr } } | undefined)?.where?.OR ?? []
  );
}

describe("loadChildUsageByPackId (FEA-4337)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("attributes ORPHAN-FK child usage to a pack via the child inventory identity", async () => {
    const { db, usageFindMany } = makeDb(
      [{ componentKind: "command", componentKey: "git-status", packId: "rtk" }],
      [
        {
          agentSessionId: "s1",
          componentKind: "command",
          componentKey: "git-status",
          invocationCount: 3,
          errorCount: 1,
          lastInvokedAt: new Date("2026-02-01"),
        },
        {
          agentSessionId: "s2",
          componentKind: "command",
          componentKey: "git-status",
          invocationCount: 2,
          errorCount: 0,
          lastInvokedAt: new Date("2026-02-02"),
        },
      ]
    );

    const byPack = await loadChildUsageByPackId(db as never, ["rtk"], ORG);

    const bucket = byPack.get("rtk");
    expect(bucket?.invocations).toBe(5);
    expect(bucket?.sessionIds.size).toBe(2);
    expect(bucket?.errors).toBe(1);
    expect(bucket?.lastInvokedAt).toEqual(new Date("2026-02-02"));

    const usageWhere = usageFindMany.mock.calls[0]?.[0]?.where;
    expect(usageWhere?.agentComponent).toBeUndefined();
    expect(usageWhere?.componentKind).toEqual({
      in: [...PLUGIN_CHILD_KINDS],
    });
  });

  it("matches child identity case/whitespace-insensitively (desktop parity)", async () => {
    const { db } = makeDb(
      [{ componentKind: "skill", componentKey: "Reviewer", packId: "pack-x" }],
      [
        {
          agentSessionId: "s1",
          componentKind: "skill",
          componentKey: "reviewer ",
          invocationCount: 4,
          errorCount: 0,
          lastInvokedAt: null,
        },
      ]
    );

    const byPack = await loadChildUsageByPackId(db as never, ["pack-x"], ORG);
    expect(byPack.get("pack-x")?.invocations).toBe(4);
  });

  it("keeps stable-FK usage written before an inventory key rename (whitlockk)", async () => {
    const { db, usageFindMany } = makeDb(
      [
        {
          id: "inv-reviewer",
          componentKind: AgentComponentKind.Skill,
          componentKey: "reviewer",
          packId: "pack-x",
        },
      ],
      [
        {
          agentSessionId: "s-before-rename",
          agentComponentId: "inv-reviewer",
          componentKind: AgentComponentKind.Skill,
          componentKey: "reviewer-extra",
          invocationCount: 6,
          errorCount: 1,
          lastInvokedAt: new Date("2026-08-01"),
        },
      ]
    );

    const byPack = await loadChildUsageByPackId(db as never, ["pack-x"], ORG);

    expect(byPack.get("pack-x")?.invocations).toBe(6);
    expect(byPack.get("pack-x")?.errors).toBe(1);
    expect(emittedPrefilterArms(usageFindMany)).toEqual([
      { agentComponentId: { in: ["inv-reviewer"] } },
      {
        componentKind: AgentComponentKind.Skill,
        componentKeyNormalized: "reviewer",
      },
    ]);
  });

  it("excludes a TOMBSTONED (uninstalled) child from the rollup (ISS-6180)", async () => {
    const { db, usageFindMany, inventoryFindMany } = makeDb(
      [
        {
          id: "inv-live",
          componentKind: AgentComponentKind.Skill,
          componentKey: "gstack-nav",
          packId: "gstack",
          uninstalledAt: null,
        },
        {
          id: "inv-dead",
          componentKind: AgentComponentKind.Mcp,
          componentKey: "gstack-mcp",
          packId: "gstack",
          uninstalledAt: new Date("2026-07-01"),
        },
      ],
      [
        {
          agentSessionId: "s1",
          componentKind: AgentComponentKind.Skill,
          componentKey: "gstack-nav",
          invocationCount: 4,
          errorCount: 0,
          lastInvokedAt: new Date("2026-08-01"),
        },
        {
          agentSessionId: "s2",
          agentComponentId: "inv-dead",
          componentKind: AgentComponentKind.Mcp,
          componentKey: "gstack-mcp",
          invocationCount: 5,
          errorCount: 2,
          lastInvokedAt: new Date("2026-08-02"),
        },
      ]
    );

    const byPack = await loadChildUsageByPackId(db as never, ["gstack"], ORG);
    const bucket = byPack.get("gstack");
    expect(bucket?.invocations).toBe(4);
    expect(bucket?.errors).toBe(0);
    expect([...(bucket?.sessionIds ?? [])]).toEqual(["s1"]);
    expect(bucket?.lastInvokedAt).toEqual(new Date("2026-08-01"));

    const invWhere = inventoryFindMany.mock.calls[0]?.[0]?.where;
    expect(invWhere?.uninstalledAt).toBeNull();
    expect(emittedPrefilterArms(usageFindMany)).toEqual([
      { agentComponentId: { in: ["inv-live"] } },
      {
        componentKind: AgentComponentKind.Skill,
        componentKeyNormalized: "gstack-nav",
      },
    ]);
  });

  it("excludes a tombstoned child whose (kind, key) a LIVE sibling still carries (ISS-6180, davetho)", async () => {
    const { db, usageFindMany } = makeDb(
      [
        {
          id: "inv-live",
          componentKind: AgentComponentKind.Skill,
          componentKey: "gstack-nav",
          packId: "gstack",
          uninstalledAt: null,
        },
        {
          id: "inv-dead",
          componentKind: AgentComponentKind.Skill,
          componentKey: "gstack-nav",
          packId: "gstack",
          uninstalledAt: new Date("2026-07-01"),
        },
      ],
      [
        {
          id: "u-live",
          agentSessionId: "s-live",
          agentComponentId: "inv-live",
          componentKind: AgentComponentKind.Skill,
          componentKey: "gstack-nav",
          invocationCount: 4,
          errorCount: 0,
          lastInvokedAt: new Date("2026-08-01"),
        },
        {
          id: "u-dead",
          agentSessionId: "s-dead",
          agentComponentId: "inv-dead",
          componentKind: AgentComponentKind.Skill,
          componentKey: "gstack-nav",
          invocationCount: 5,
          errorCount: 2,
          lastInvokedAt: new Date("2026-08-02"),
        },
      ]
    );

    const byPack = await loadChildUsageByPackId(db as never, ["gstack"], ORG);
    const bucket = byPack.get("gstack");
    expect(bucket?.invocations).toBe(4);
    expect(bucket?.errors).toBe(0);
    expect([...(bucket?.sessionIds ?? [])]).toEqual(["s-live"]);
    expect(bucket?.lastInvokedAt).toEqual(new Date("2026-08-01"));

    expect(usageFindMany.mock.calls[0]?.[0]?.where?.AND).toEqual([
      usageWithoutTombstonedInventoryWhere(),
    ]);
  });

  it("keeps a NULL-FK child row, so the natural-key fallback survives the tombstone exclusion (ISS-6180)", async () => {
    const { db } = makeDb(
      [
        {
          id: "inv-live",
          componentKind: AgentComponentKind.Skill,
          componentKey: "gstack-nav",
          packId: "gstack",
          uninstalledAt: null,
        },
      ],
      [
        {
          id: "u-unlinked",
          agentSessionId: "s-unlinked",
          agentComponentId: null,
          componentKind: AgentComponentKind.Skill,
          componentKey: "gstack-nav",
          invocationCount: 6,
          errorCount: 1,
          lastInvokedAt: new Date("2026-08-03"),
        },
      ]
    );

    const byPack = await loadChildUsageByPackId(db as never, ["gstack"], ORG);
    expect(byPack.get("gstack")?.invocations).toBe(6);
    expect(byPack.get("gstack")?.errors).toBe(1);
  });

  it("attributes an orphan-FK child under two packs to ONE pack, so the summed list rollup can't double-count (whitlockk)", async () => {
    const { db } = makeDb(
      [
        { componentKind: "command", componentKey: "shared", packId: "pack-b" },
        { componentKind: "command", componentKey: "shared", packId: "pack-a" },
      ],
      [
        {
          agentSessionId: "s1",
          agentComponentId: null,
          componentKind: "command",
          componentKey: "shared",
          invocationCount: 7,
          errorCount: 2,
          lastInvokedAt: null,
        },
      ]
    );

    const byPack = await loadChildUsageByPackId(
      db as never,
      ["pack-a", "pack-b"],
      ORG
    );
    expect(byPack.get("pack-a")?.invocations).toBe(7);
    expect(byPack.get("pack-b")).toBeUndefined();

    const rollup = sumPluginChildUsage(["pack-a", "pack-b"], byPack);
    expect(rollup.invocations).toBe(7);
    expect(rollup.errors).toBe(2);
    expect(rollup.sessionIds.size).toBe(1);
  });

  it("credits a usage row's authoritative agentComponentId FK to that inventory row's pack, not an org-global identity match (whitlockk)", async () => {
    const { db } = makeDb(
      [
        {
          id: "inv-a",
          componentKind: "skill",
          componentKey: "reviewer",
          packId: "pack-a",
        },
        {
          id: "inv-b",
          componentKind: "skill",
          componentKey: "reviewer",
          packId: "pack-b",
        },
      ],
      [
        {
          agentSessionId: "s1",
          agentComponentId: "inv-b",
          componentKind: "skill",
          componentKey: "reviewer",
          invocationCount: 5,
          errorCount: 0,
          lastInvokedAt: new Date("2026-03-01"),
        },
      ]
    );

    const byPack = await loadChildUsageByPackId(
      db as never,
      ["pack-a", "pack-b"],
      ORG
    );
    expect(byPack.get("pack-b")?.invocations).toBe(5);
    expect(byPack.get("pack-a")).toBeUndefined();
  });

  it("keeps the requested pack's usage even when it sorts BEYOND the MAX cap behind unrelated org activity (whitlockk)", async () => {
    const targetRow: ChildUsageRow = {
      id: "z-target",
      agentSessionId: "s-target",
      agentComponentId: null,
      componentKind: "command",
      componentKey: "target-cmd",
      invocationCount: 11,
      errorCount: 0,
      lastInvokedAt: new Date("2020-01-01"),
    };
    const noise: ChildUsageRow[] = Array.from({ length: 50 }, (_, i) => ({
      id: `noise-${i}`,
      agentSessionId: `noise-s-${i}`,
      agentComponentId: null,
      componentKind: "command",
      componentKey: "unrelated-cmd",
      invocationCount: 1,
      errorCount: 0,
      lastInvokedAt: new Date(2026, 0, i + 1),
    }));

    const { db, usageFindMany } = makeDb(
      [
        {
          componentKind: "command",
          componentKey: "target-cmd",
          packId: "target-pack",
        },
      ],
      [...noise, targetRow]
    );

    const byPack = await loadChildUsageByPackId(
      db as never,
      ["target-pack"],
      ORG
    );
    expect(byPack.get("target-pack")?.invocations).toBe(11);
    expect(emittedPrefilterArms(usageFindMany)).toEqual([
      { agentComponentId: { in: ["inventory-0"] } },
      {
        componentKind: "command",
        componentKeyNormalized: "target-cmd",
      },
    ]);
  });

  it("keeps a QUIET pack's usage when a busy sibling pack fills the read (ISS-6891)", async () => {
    const quietRow: ChildUsageRow = {
      id: "z-quiet",
      agentSessionId: "s-quiet",
      agentComponentId: null,
      componentKind: "command",
      componentKey: "quiet-cmd",
      invocationCount: 7,
      errorCount: 0,
      lastInvokedAt: new Date("2020-01-01"),
    };
    const busyRows: ChildUsageRow[] = Array.from(
      { length: FORMER_CHILD_USAGE_CAP },
      (_unused, index) => ({
        id: `busy-${index}`,
        agentSessionId: `busy-s-${index}`,
        agentComponentId: null,
        componentKind: "command",
        componentKey: "busy-cmd",
        invocationCount: 1,
        errorCount: 0,
        lastInvokedAt: new Date(2026, 0, 1, 0, 0, index),
      })
    );

    const { db } = makeDb(
      [
        {
          componentKind: "command",
          componentKey: "busy-cmd",
          packId: "busy-pack",
        },
        {
          componentKind: "command",
          componentKey: "quiet-cmd",
          packId: "quiet-pack",
        },
      ],
      [...busyRows, quietRow]
    );

    const byPack = await loadChildUsageByPackId(
      db as never,
      ["busy-pack", "quiet-pack"],
      ORG
    );

    expect(byPack.get("quiet-pack")?.invocations).toBe(7);
    expect(byPack.get("busy-pack")?.invocations).toBe(FORMER_CHILD_USAGE_CAP);
  });

  it("returns an empty map (no usage read) when no child inventory matches", async () => {
    const { db, usageFindMany } = makeDb(
      [],
      [
        {
          agentSessionId: "s1",
          componentKind: "command",
          componentKey: "git-status",
          invocationCount: 9,
          errorCount: 0,
          lastInvokedAt: null,
        },
      ]
    );

    const byPack = await loadChildUsageByPackId(db as never, ["rtk"], ORG);
    expect(byPack.size).toBe(0);
    expect(usageFindMany).not.toHaveBeenCalled();
  });

  it("returns an empty map for an empty packIds list", async () => {
    const { db, inventoryFindMany } = makeDb([], []);
    const byPack = await loadChildUsageByPackId(db as never, [], ORG);
    expect(byPack.size).toBe(0);
    expect(inventoryFindMany).not.toHaveBeenCalled();
  });
});

describe("loadPluginChildUsage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("unions candidate packs (packIds ∪ key) across plugins before loading", async () => {
    const { db, inventoryFindMany } = makeDb(
      [{ componentKind: "command", componentKey: "git-status", packId: "rtk" }],
      [
        {
          agentSessionId: "s1",
          componentKind: "command",
          componentKey: "git-status",
          invocationCount: 5,
          errorCount: 0,
          lastInvokedAt: null,
        },
      ]
    );

    const byPack = await loadPluginChildUsage(
      db as never,
      [{ packIds: new Set(["rtk"]), key: "rtk" }],
      ORG
    );
    expect(byPack.get("rtk")?.invocations).toBe(5);
    const invWhere = inventoryFindMany.mock.calls[0]?.[0]?.where;
    expect(invWhere?.packId?.in).toContain("rtk");
  });

  it("returns an empty map when no plugin has a pack association", async () => {
    const { db } = makeDb([], []);
    const byPack = await loadPluginChildUsage(
      db as never,
      [{ packIds: new Set<string>(), key: null }],
      ORG
    );
    expect(byPack.size).toBe(0);
  });
});

describe("pluginPackCandidates / sumPluginChildUsage", () => {
  it("includes the plugin's own key alongside its folded pack ids", () => {
    const candidates = pluginPackCandidates({
      packIds: new Set(["p1", "p2"]),
      key: "rtk",
    });
    expect([...candidates].sort()).toEqual(["p1", "p2", "rtk"]);
  });

  it("unions sessions across candidate packs so a shared session counts once", () => {
    const byPack = new Map([
      [
        "p1",
        {
          invocations: 3,
          errors: 1,
          sessionIds: new Set(["s1", "s2"]),
          lastInvokedAt: new Date("2026-01-01"),
        },
      ],
      [
        "p2",
        {
          invocations: 4,
          errors: 0,
          sessionIds: new Set(["s2", "s3"]),
          lastInvokedAt: new Date("2026-01-05"),
        },
      ],
    ]);
    const rollup = sumPluginChildUsage(["p1", "p2"], byPack);
    expect(rollup.invocations).toBe(7);
    expect(rollup.errors).toBe(1);
    expect(rollup.sessionIds.size).toBe(3);
    expect(rollup.lastInvokedAt).toEqual(new Date("2026-01-05"));
  });
});

describe("emitPackIdentity (ISS-5534)", () => {
  it("emits a plugin's full rollup candidate set, sorted", () => {
    const merged = {
      kind: AgentComponentKind.Plugin,
      key: "rtk",
      packIds: new Set(["p2", "p1"]),
    };
    expect(emitPackIdentity(merged)).toEqual({
      packIds: ["p1", "p2", "rtk"],
    });
    expect(emitPackIdentity(merged).packIds).toEqual(
      [...pluginPackCandidates(merged)].sort()
    );
  });

  it("emits the pack a CHILD row belongs to, without folding in its own key", () => {
    expect(
      emitPackIdentity({
        kind: AgentComponentKind.Skill,
        key: "code-review",
        packIds: new Set(["rtk"]),
      })
    ).toEqual({ packIds: ["rtk"] });
  });

  it("OMITS the field for a component that belongs to no pack", () => {
    expect(
      emitPackIdentity({
        kind: AgentComponentKind.Subagent,
        key: "orchestrator",
        packIds: new Set(),
      })
    ).toEqual({});
  });

  it("OMITS the field for a key-less plugin with no folded packs", () => {
    expect(
      emitPackIdentity({
        kind: AgentComponentKind.Plugin,
        key: null,
        packIds: new Set(),
      })
    ).toEqual({});
  });
});
