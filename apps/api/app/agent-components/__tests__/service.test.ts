import {
  AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS,
  AgentComponentSortDir,
  AgentComponentSortKey,
  SourceAccessState,
  SourceOccurrenceType,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics";
import {
  AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS,
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  listByArtifactIds: vi.fn(),
  resolveGitAuthors: vi.fn(),
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
}));

vi.mock("../component-git-authors", () => ({
  resolveGitAuthorsByDefinitionHash: mocks.resolveGitAuthors,
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
  SourceOccurrenceType: { repository: "repository", local: "local" },
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: {
    listByArtifactIds: mocks.listByArtifactIds,
  },
}));

import {
  buildComputeTarget,
  buildInventoryRow,
  buildSentinelComputeTarget,
  buildServiceDb,
} from "@/__tests__/support/agent-components/service-db-double";
import {
  inventorySpineCall,
  type OrphanUsageShape,
  orphanGroupByCalls,
} from "@/__tests__/support/agent-components/usage-lane-doubles";
import { agentComponentsService } from "../service";

type FindManyArgs = { select?: Record<string, unknown> } | undefined;
function isVersionAttributionRead(args: FindManyArgs): boolean {
  return (
    args?.select?.componentVersionHash === true &&
    args?.select?.definitionVersionId === true
  );
}

function installDb(
  db: Record<string, unknown>,
  orphanUsage: readonly OrphanUsageShape[] = []
) {
  const dbWithDefaults = buildServiceDb(db, orphanUsage);
  mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(dbWithDefaults)
  );
  mocks.withDb.tx.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(dbWithDefaults)
  );
  return dbWithDefaults;
}

function usageDelegate(groupBy: unknown): Record<string, unknown> {
  return { groupBy };
}

function buildUsageRow(
  agentSessionId: string,
  invocationCount: number,
  organizationId = "org-1",
  lastInvokedAt: Date | null = null,
  harness: string | null = null
) {
  return {
    agentSessionId,
    invocationCount,
    lastInvokedAt,
    harness,
    session: {
      artifactId: agentSessionId,
      artifact: { organizationId },
    },
  };
}

function detailInventoryDefaults(): Record<string, unknown> {
  return {
    id: "ac-1",
    computeTargetId: "target-1",
    componentKind: "command",
    componentKey: "code-review",
    externalComponentId: "command::code-review",
    harness: "claude",
    name: "Code Review",
    sourceUrl: null,
    installPath: null,
    scope: null,
    projectPath: null,
    description: null,
    firstSeenAt: new Date("2026-01-01"),
    lastSeenAt: new Date("2026-01-10"),
    computeTarget: buildComputeTarget("target-1", "user-1"),
  };
}

beforeEach(() => {
  mocks.resolveGitAuthors.mockResolvedValue(new Map());
});

function gitAuthor(key: string, name: string, evidenceAt: string) {
  return { key, name, evidenceAt: new Date(evidenceAt) };
}

describe("agentComponentsService.listForOrg", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns only the calling org's components (org-scoping)", async () => {
    const orgComponentRow = buildInventoryRow({
      id: "ac-org-1",
      organizationId: "org-1",
    });
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([orgComponentRow]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0].id).toBe("ac-org-1");
  });

  it("emits Pack sourceType + the pack id as source for a pack-backed row", async () => {
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([
          buildInventoryRow({
            packId: "acme-pack",
            sourceUrl: "github.com/acme/repo",
          }),
        ]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items[0].sourceType).toBe(SourceType.Pack);
    expect(result.items[0].source).toBe("acme-pack");
  });

  it("surfaces cloud-authored (sentinel-owned) org-custom agents backfilled from catalog_items (FEA-2923 Gap A)", async () => {
    // deterministic external id, slug as key, source_repo as sourceUrl.
    const cloudAgentRow = buildInventoryRow({
      id: "ac-cloud-reviewer",
      organizationId: "org-1",
      computeTargetId: "sentinel-org-1",
      componentKind: "subagent",
      externalComponentId: "cloud:agent:legacy-reviewer-1",
      name: "Reviewer",
      componentKey: "reviewer",
      sourceUrl: "github.com/acme/repo",
      metadata: { cloudAuthored: true, source: "org_custom" },
      computeTarget: buildSentinelComputeTarget("sentinel-org-1", "owner-1"),
    });
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([cloudAgentRow]),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "owner-1",
            firstName: "Org",
            lastName: "Owner",
            email: "owner-1@example.com",
          },
        ]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      name: "Reviewer",
      kind: "subagent",
      source: "github.com/acme/repo",
      collaborators: [],
      computeTargetIds: ["sentinel-org-1"],
    });
    expect(result.items[0]).not.toHaveProperty("owner");
  });

  it("rolls up instance-unique 'Claude subagent <id>' rows into one general-purpose entry (FEA-2923)", async () => {
    const spawnA = buildInventoryRow({
      id: "ac-sub-a",
      computeTargetId: "device-1",
      componentKind: "subagent",
      externalComponentId: "local:claude-subagent-a00eeb0c",
      name: "Claude subagent a00eeb0c",
      componentKey: "Claude subagent a00eeb0c",
      computeTarget: buildComputeTarget("device-1", "owner-1"),
    });
    const spawnB = buildInventoryRow({
      id: "ac-sub-b",
      computeTargetId: "device-1",
      componentKind: "subagent",
      externalComponentId: "local:claude-subagent-a00f43fc",
      name: "Claude subagent a00f43fc",
      componentKey: "Claude subagent a00f43fc",
      computeTarget: buildComputeTarget("device-1", "owner-1"),
    });
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([spawnA, spawnB]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      kind: "subagent",
      name: "general-purpose",
    });
  });

  it("does not roll up a genuinely-typed subagent (subagent_type set)", async () => {
    const typed = buildInventoryRow({
      id: "ac-sub-explore",
      componentKind: "subagent",
      externalComponentId: "local:explore",
      name: "Explore",
      componentKey: "Explore",
      computeTarget: buildComputeTarget("device-1", "owner-1"),
    });
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([typed]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      kind: "subagent",
      name: "Explore",
    });
  });

  it("merges a cloud-authored agent and its device-synced twin into one org entry (shared identity, both provenance targets)", async () => {
    const cloudRow = buildInventoryRow({
      id: "ac-cloud",
      computeTargetId: "sentinel-org-1",
      componentKind: "subagent",
      externalComponentId: "cloud:agent:legacy-1",
      name: "Reviewer",
      componentKey: "reviewer",
      computeTarget: buildComputeTarget("sentinel-org-1", "owner-1"),
    });
    const deviceRow = buildInventoryRow({
      id: "ac-device",
      computeTargetId: "device-1",
      componentKind: "subagent",
      externalComponentId: "local:reviewer",
      name: "Reviewer",
      componentKey: "reviewer",
      computeTarget: buildComputeTarget("device-1", "owner-1"),
    });
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([cloudRow, deviceRow]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0].computeTargetIds.sort()).toEqual([
      "device-1",
      "sentinel-org-1",
    ]);
  });

  it("does not leak another org's cloud-authored agents (cross-org isolation)", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    installDb({ agentComponent: { findMany } });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(0);
    expect(findMany.mock.calls[0]?.[0]?.where).toMatchObject({
      organizationId: "org-1",
    });
  });

  it("bounds memory: both population lanes cap DISTINCT IDENTITIES, ordered deterministically (ISS-4797)", async () => {
    const inventoryFindMany = vi.fn().mockResolvedValue([]);
    const db = installDb({
      agentComponent: { findMany: inventoryFindMany },
    });

    await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    const invArgs = inventoryFindMany.mock.calls[0]?.[0];
    expect(invArgs?.orderBy).toBeDefined();
    expect(invArgs?.take).toBeUndefined();
    expect(inventorySpineCall(db.agentComponent)).toBeUndefined();

    for (const call of orphanGroupByCalls(db.agentComponentSessionUsage)) {
      expect(call.take).toBeUndefined();
    }
  });

  it("applies the active `search` filter to the orphan-usage query so usage-only rows can't leak across filters (FEA-3215)", async () => {
    const inventoryFindMany = vi.fn().mockResolvedValue([]);
    const db = installDb({
      agentComponent: { findMany: inventoryFindMany },
    });

    await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
      search: "review",
      harness: "codex",
    });

    const orphanWhere = orphanGroupByCalls(db.agentComponentSessionUsage)[0]
      ?.where;
    expect(orphanWhere).toMatchObject({
      OR: [{ componentKey: { contains: "review", mode: "insensitive" } }],
    });
    expect(orphanWhere?.harness).toBeUndefined();
  });

  it("FEA-3758: filters the list by the DERIVED harness (post-fold), not the inventory column", async () => {
    const explorer = buildInventoryRow({
      id: "ac-explorer-filter",
      componentKind: "subagent",
      componentKey: "explorer",
      name: "explorer",
      harness: null,
      sessionUsages: [buildUsageRow("sess-codex", 2, "org-1", null, "codex")],
    });
    const planner = buildInventoryRow({
      id: "ac-planner-filter",
      componentKind: "subagent",
      componentKey: "planner",
      name: "planner",
      harness: null,
      sessionUsages: [buildUsageRow("sess-claude", 3, "org-1", null, "claude")],
    });

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([explorer, planner]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
      harness: "codex",
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.name).toBe("explorer");
    expect(result.items[0]?.harness).toBe("codex");
    expect(result.total).toBe(1);
  });

  it("carries the (kind, key) identity of inventory rows that matched `search` on `name` alone into the orphan-usage query, so their usage isn't undercounted (FEA-3215)", async () => {
    const inventoryFindMany = vi.fn().mockResolvedValue([
      buildInventoryRow({
        componentKind: "agent",
        name: "Code Review",
        componentKey: "CR-Helper",
      }),
    ]);
    const db = installDb({
      agentComponent: { findMany: inventoryFindMany },
    });

    await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
      search: "review",
    });

    const orphanWhere = orphanGroupByCalls(db.agentComponentSessionUsage)[0]
      ?.where;
    expect(orphanWhere?.OR).toEqual([
      { componentKey: { contains: "review", mode: "insensitive" } },
      { componentKind: "agent", componentKeyNormalized: "cr-helper" },
    ]);
  });

  it("does not carry a name-matched key into the orphan-usage query for a different componentKind (FEA-3215)", async () => {
    const inventoryFindMany = vi.fn().mockResolvedValue([
      buildInventoryRow({
        componentKind: "agent",
        name: "Code Review",
        componentKey: "cr-helper",
      }),
    ]);
    const db = installDb({
      agentComponent: { findMany: inventoryFindMany },
    });

    await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
      search: "review",
    });

    const orphanWhere = orphanGroupByCalls(db.agentComponentSessionUsage)[0]
      ?.where;
    const carriedArms = orphanWhere?.OR as
      | { componentKind?: string; componentKey?: Record<string, unknown> }[]
      | undefined;
    expect(carriedArms).toHaveLength(2);
    for (const arm of carriedArms ?? []) {
      if (!("contains" in (arm.componentKey ?? {}))) {
        expect(arm.componentKind).toBe("agent");
      }
    }
  });

  it("deduplicates two compute-target rows with the same (componentKind, componentKey) into one org-level entry", async () => {
    const sharedKind = "command";
    const sharedKey = "code-review";
    const row1 = buildInventoryRow({
      id: "ac-target1",
      computeTargetId: "target-1",
      componentKind: sharedKind,
      componentKey: sharedKey,
      name: "Code Review",
      computeTarget: buildComputeTarget("target-1", "user-1"),
      sessionUsages: [buildUsageRow("sess-1", 3)],
    });
    const row2 = buildInventoryRow({
      id: "ac-target2",
      computeTargetId: "target-2",
      componentKind: sharedKind,
      componentKey: sharedKey,
      name: "Code Review",
      computeTarget: buildComputeTarget("target-2", "user-2", {
        id: "user-2",
        firstName: "Bob",
        lastName: "Smith",
        email: "bob@example.com",
      }),
      sessionUsages: [buildUsageRow("sess-2", 7)],
    });

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([row1, row2]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    const item = result.items[0];
    expect(item).toBeDefined();
    expect(item?.computeTargetIds).toContain("target-1");
    expect(item?.computeTargetIds).toContain("target-2");
  });

  it("aggregates invocationCount org-wide across all inventory rows", async () => {
    const row1 = buildInventoryRow({
      id: "ac-1",
      componentKind: "skill",
      componentKey: "my-skill",
      computeTarget: buildComputeTarget("target-1", "user-1"),
      sessionUsages: [buildUsageRow("sess-1", 5)],
    });
    const row2 = buildInventoryRow({
      id: "ac-2",
      computeTargetId: "target-2",
      componentKind: "skill",
      componentKey: "my-skill",
      computeTarget: buildComputeTarget("target-2", "user-2", {
        id: "user-2",
        firstName: "Carol",
        lastName: null,
        email: "carol@example.com",
      }),
      sessionUsages: [buildUsageRow("sess-2", 10)],
    });

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([row1, row2]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.invocations).toBe(15);
  });

  it("projects lastInvokedAt as the max usage lastInvokedAt across all inventory rows (FEA-3179)", async () => {
    const older = new Date("2026-03-01T00:00:00.000Z");
    const newer = new Date("2026-03-05T12:00:00.000Z");
    const row1 = buildInventoryRow({
      id: "ac-1",
      componentKind: "skill",
      componentKey: "my-skill",
      computeTarget: buildComputeTarget("target-1", "user-1"),
      sessionUsages: [buildUsageRow("sess-1", 5, "org-1", older)],
    });
    const row2 = buildInventoryRow({
      id: "ac-2",
      computeTargetId: "target-2",
      componentKind: "skill",
      componentKey: "my-skill",
      computeTarget: buildComputeTarget("target-2", "user-2", {
        id: "user-2",
        firstName: "Carol",
        lastName: null,
        email: "carol@example.com",
      }),
      sessionUsages: [buildUsageRow("sess-2", 10, "org-1", newer)],
    });

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([row1, row2]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.lastInvokedAt).toBe(newer.toISOString());
  });

  it("omits lastInvokedAt for a component with no usage rows (FEA-3179)", async () => {
    const row = buildInventoryRow({
      id: "ac-never-used",
      componentKind: "config",
      componentKey: "settings",
      name: "Settings",
      computeTarget: buildComputeTarget("target-1", "user-1"),
      sessionUsages: [],
    });

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([row]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.lastInvokedAt).toBeUndefined();
  });

  it("folds orphaned (null-FK) usage into the matching entry's totals", async () => {
    const row = buildInventoryRow({
      id: "ac-1",
      componentKind: "skill",
      componentKey: "my-skill",
      name: "My Skill",
      computeTarget: buildComputeTarget("target-1", "user-1"),
      sessionUsages: [buildUsageRow("sess-linked", 4)],
    });

    installDb(
      {
        agentComponent: {
          findMany: vi.fn().mockResolvedValue([row]),
        },
      },
      [
        {
          agentSessionId: "sess-orphan",
          componentKind: "skill",
          componentKey: "my-skill",
          invocationCount: 6,
        },
      ]
    );

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.invocations).toBe(10);
    expect(result.items[0]?.sessions).toBe(2);
  });

  it("surfaces a component that exists only as session usage (no inventory row) — Gap B", async () => {
    installDb(
      {
        agentComponent: {
          findMany: vi.fn().mockResolvedValue([]),
        },
      },
      [
        {
          agentSessionId: "sess-orphan",
          componentKind: "skill",
          componentKey: "used-only-skill",
          harness: "claude",
          invocationCount: 9,
          firstInvokedAt: new Date("2026-03-01T00:00:00.000Z"),
          lastInvokedAt: new Date("2026-03-05T00:00:00.000Z"),
        },
      ]
    );

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    const item = result.items[0];
    expect(item?.name).toBe("used-only-skill");
    expect(item?.kind).toBe("skill");
    expect(item?.harness).toBe("claude");
    expect(item?.invocations).toBe(9);
    expect(item?.sessions).toBe(1);
    expect(item?.computeTargetIds).toEqual([]);
    expect(item?.firstSeenAt).toBe("2026-03-01T00:00:00.000Z");
    expect(item?.lastSeenAt).toBe("2026-03-05T00:00:00.000Z");
  });

  it("FEA-3758: attributes harness from the sessions a subagent ran in, not the (null/defaulted) inventory harness", async () => {
    const row = buildInventoryRow({
      id: "ac-explorer",
      componentKind: "subagent",
      componentKey: "explorer",
      name: "explorer",
      harness: null,
      sessionUsages: [
        buildUsageRow("sess-codex-1", 3, "org-1", null, "codex"),
        buildUsageRow("sess-codex-2", 5, "org-1", null, "codex"),
      ],
    });

    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([row]) },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.harness).toBe("codex");
    expect(result.items[0]?.invocations).toBe(8);
    expect(result.items[0]?.sessions).toBe(2);
  });

  it("FEA-3758: reports 'both' for a component used across claude and codex sessions", async () => {
    const row = buildInventoryRow({
      id: "ac-multi",
      componentKind: "subagent",
      componentKey: "general-purpose",
      name: "general-purpose",
      harness: "claude",
      sessionUsages: [
        buildUsageRow("sess-claude", 2, "org-1", null, "claude"),
        buildUsageRow("sess-codex", 4, "org-1", null, "codex"),
      ],
    });

    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([row]) },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items[0]?.harness).toBe("both");
  });

  it("FEA-3758: falls back to the inventory harness when no usage carries one", async () => {
    const row = buildInventoryRow({
      id: "ac-configured",
      componentKind: "skill",
      componentKey: "unused-skill",
      name: "unused-skill",
      harness: "codex",
      sessionUsages: [],
    });

    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([row]) },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items[0]?.harness).toBe("codex");
  });

  it("merges (not duplicates) a synthetic orphan entry into a matching inventory row", async () => {
    const row = buildInventoryRow({
      id: "ac-inv-1",
      componentKind: "skill",
      componentKey: "shared-skill",
      name: "Shared Skill",
      computeTarget: buildComputeTarget("target-1", "user-1"),
      sessionUsages: [buildUsageRow("sess-linked", 4)],
    });

    installDb(
      {
        agentComponent: {
          findMany: vi.fn().mockResolvedValue([row]),
        },
      },
      [
        {
          agentSessionId: "sess-orphan",
          componentKind: "skill",
          componentKey: "shared-skill",
          harness: "claude",
          invocationCount: 6,
          firstInvokedAt: null,
          lastInvokedAt: null,
        },
      ]
    );

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    const item = result.items[0];
    expect(item?.id).toBe("ac-inv-1");
    expect(item?.name).toBe("Shared Skill");
    expect(item?.invocations).toBe(10);
    expect(item?.sessions).toBe(2);
  });

  it("does not leak another org's orphan usage as a synthetic entry (cross-org isolation)", async () => {
    const db = installDb(
      {
        agentComponent: {
          findMany: vi.fn().mockResolvedValue([]),
        },
      },
      [
        {
          agentSessionId: "sess-org1",
          componentKind: "skill",
          componentKey: "org1-skill",
          harness: "claude",
          invocationCount: 2,
          firstInvokedAt: null,
          lastInvokedAt: null,
        },
      ]
    );

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items.map((i) => i.name)).toEqual(["org1-skill"]);
    const orphanReads = orphanGroupByCalls(db.agentComponentSessionUsage);
    expect(orphanReads.length).toBeGreaterThan(0);
    for (const args of orphanReads) {
      expect(args?.where?.session).toBeDefined();
    }
  });

  it("orders equal-sort-key rows deterministically by id (stable paging)", async () => {
    const rows = ["ac-c", "ac-a", "ac-b"].map((id) =>
      buildInventoryRow({
        id,
        componentKind: "skill",
        componentKey: id,
        name: "same-name",
        computeTarget: buildComputeTarget("target-1", "user-1"),
        sessionUsages: [],
      })
    );

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue(rows),
      },
    });

    const page1 = await agentComponentsService.listForOrg("org-1", {
      limit: 2,
      offset: 0,
      sortBy: AgentComponentSortKey.Name,
      sortDir: AgentComponentSortDir.Asc,
    });
    const page2 = await agentComponentsService.listForOrg("org-1", {
      limit: 2,
      offset: 2,
      sortBy: AgentComponentSortKey.Name,
      sortDir: AgentComponentSortDir.Asc,
    });

    expect(page1.items.map((i) => i.id)).toEqual(["ac-a", "ac-b"]);
    expect(page2.items.map((i) => i.id)).toEqual(["ac-c"]);
  });

  it("returns hasMore=true when there are more results beyond the page", async () => {
    const rows = ["skill-a", "skill-b", "skill-c"].map((key, i) =>
      buildInventoryRow({
        id: `ac-${i}`,
        componentKind: "skill",
        componentKey: key,
        name: key,
        computeTarget: buildComputeTarget("target-1", "user-1"),
        sessionUsages: [],
      })
    );

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue(rows),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 2,
      offset: 0,
    });

    expect(result.total).toBe(3);
    expect(result.items).toHaveLength(2);
    expect(result.hasMore).toBe(true);
  });

  it("returns usage=0 for hook kind (on-read derivation — zero usage is real, not missing)", async () => {
    const hookRow = buildInventoryRow({
      id: "ac-hook-1",
      componentKind: "hook",
      componentKey: "pre-commit",
      name: "pre-commit",
      computeTarget: buildComputeTarget("target-1", "user-1"),
      sessionUsages: [],
    });

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([hookRow]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.invocations).toBe(0);
    expect(result.items[0]?.sessions).toBe(0);
  });

  it("filters out usage rows from another org (belt-and-suspenders org guard)", async () => {
    const row = buildInventoryRow({
      id: "ac-1",
      componentKind: "command",
      componentKey: "test-cmd",
      computeTarget: buildComputeTarget("target-1", "user-1"),
      sessionUsages: [
        buildUsageRow("sess-other", 99, "org-2"),
        buildUsageRow("sess-1", 3, "org-1"),
      ],
    });

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([row]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items[0]?.invocations).toBe(3);
  });

  it("returns an empty list when no components exist for the org", async () => {
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(0);
    expect(result.total).toBe(0);
    expect(result.hasMore).toBe(false);
  });

  it("rolls up ORPHAN-FK child usage into a plugin's invocations/sessions (FEA-4337)", async () => {
    const pluginRow = buildInventoryRow({
      id: "ac-plugin-rtk",
      componentKind: "plugin",
      externalComponentId: "plugin::rtk",
      name: "RTK",
      componentKey: "rtk",
      packId: "rtk",
      sessionUsages: [],
    });
    const childInventoryRow = buildInventoryRow({
      id: "ac-git-status",
      componentKind: "command",
      externalComponentId: "command::git-status",
      name: "Git Status",
      componentKey: "git-status",
      packId: "rtk",
      sessionUsages: [],
    });

    const childUsage = [
      { invocations: 3, session: "sess-1" },
      { invocations: 2, session: "sess-2" },
    ].map((row, index) => ({
      id: `child-usage-${index}`,
      agentSessionId: row.session,
      componentKind: "command",
      componentKey: "git-status",
      invocationCount: row.invocations,
      errorCount: 0,
      lastInvokedAt: null,
    }));
    const usageFindMany = vi
      .fn()
      .mockImplementation(({ where }: { where: Record<string, unknown> }) => {
        if (where.componentKind && where.agentComponentId === undefined) {
          return Promise.resolve(childUsage);
        }
        return Promise.resolve([]);
      });

    const inventoryFindMany = vi
      .fn()
      .mockImplementation(({ where }: { where?: Record<string, unknown> }) => {
        if (where?.componentKind && where?.packId) {
          return Promise.resolve([childInventoryRow]);
        }
        return Promise.resolve([pluginRow, childInventoryRow]);
      });

    installDb({
      agentComponent: {
        findMany: inventoryFindMany,
      },
      agentComponentSessionUsage: {
        findMany: usageFindMany,
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(2);
    const plugin = result.items.find((i) => i.kind === "plugin");
    expect(plugin).toBeDefined();
    expect(plugin?.invocations).toBe(5);
    expect(plugin?.sessions).toBe(2);
    const childCall = usageFindMany.mock.calls.find(
      ([arg]) =>
        arg?.where?.componentKind && arg?.where?.agentComponentId === undefined
    );
    expect(childCall?.[0]?.where?.agentComponent).toBeUndefined();
  });
});

describe("agentComponentsService.listForOrg — authors (ISS-14298)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByArtifactIds.mockResolvedValue([]);
    mocks.resolveGitAuthors.mockResolvedValue(new Map());
  });

  function linkedVersion(kind: string, key: string, hash: string, fp: string) {
    return {
      componentKind: kind,
      componentKey: key,
      contentHash: hash,
      definitionVersion: { definitionHash: fp },
    };
  }

  it("emits the git authors of the version's fingerprint in evidence order, resolved for the org", async () => {
    installDb({
      agentComponent: {
        findMany: vi
          .fn()
          .mockResolvedValue([buildInventoryRow({ contentHash: "hash-1" })]),
      },
      agentComponentVersion: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            linkedVersion("skill", "my-skill", "hash-1", "fp-1"),
          ]),
      },
    });
    mocks.resolveGitAuthors.mockResolvedValue(
      new Map([
        [
          "fp-1",
          [
            gitAuthor("github:2", "later", "2026-01-05T00:00:00Z"),
            gitAuthor("closedloop:u-1", "Dana First", "2026-01-01T00:00:00Z"),
          ],
        ],
      ])
    );

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items[0].collaborators).toEqual(["Dana First", "later"]);
    expect(mocks.resolveGitAuthors).toHaveBeenCalledWith(
      expect.anything(),
      "org-1",
      ["fp-1"]
    );
  });

  it("emits an empty collaborators set for a row with no linked DefinitionVersion (skew-safe)", async () => {
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([buildInventoryRow()]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0].collaborators).toEqual([]);
    expect(result.items[0]).not.toHaveProperty("owner");
  });

  it("names no installer: a synced row with no evidence has no author, whoever synced it", async () => {
    const userFindMany = vi.fn().mockResolvedValue([
      {
        id: "user-1",
        firstName: "Ada",
        lastName: "Lovelace",
        email: "a@x.test",
      },
    ]);
    installDb({
      agentComponent: {
        findMany: vi
          .fn()
          .mockResolvedValue([buildInventoryRow({ contentHash: "hash-1" })]),
      },
      agentComponentVersion: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            linkedVersion("skill", "my-skill", "hash-1", "fp-1"),
          ]),
      },
      user: { findMany: userFindMany },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items[0].collaborators).toEqual([]);
    expect(result.items[0]).not.toHaveProperty("owner");
    const filtered = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
      collaborator: "Ada",
    });
    expect(filtered.total).toBe(0);
  });

  it("lists a plugin-scope definition's git authors like any other component's", async () => {
    installDb({
      agentComponent: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            buildInventoryRow({ contentHash: "hash-1", scope: "plugin" }),
          ]),
      },
      agentComponentVersion: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            linkedVersion("skill", "my-skill", "hash-1", "fp-1"),
          ]),
      },
    });
    mocks.resolveGitAuthors.mockResolvedValue(
      new Map([
        ["fp-1", [gitAuthor("closedloop:u-1", "Ada", "2026-01-01T00:00:00Z")]],
      ])
    );

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items[0].collaborators).toEqual(["Ada"]);
  });

  it("filters the list to components authored by a given collaborator", async () => {
    const rowAlice = buildInventoryRow({
      id: "ac-alice",
      componentKey: "alice-skill",
      externalComponentId: "skill::alice-skill",
      name: "Alice Skill",
      contentHash: "hash-alice",
    });
    const rowBob = buildInventoryRow({
      id: "ac-bob",
      componentKey: "bob-skill",
      externalComponentId: "skill::bob-skill",
      name: "Bob Skill",
      contentHash: "hash-bob",
    });
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([rowAlice, rowBob]),
      },
      agentComponentVersion: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            linkedVersion("skill", "alice-skill", "hash-alice", "fp-alice"),
            linkedVersion("skill", "bob-skill", "hash-bob", "fp-bob"),
          ]),
      },
    });
    mocks.resolveGitAuthors.mockResolvedValue(
      new Map([
        [
          "fp-alice",
          [gitAuthor("closedloop:u-a", "Alice A", "2026-01-01T00:00:00Z")],
        ],
        [
          "fp-bob",
          [gitAuthor("closedloop:u-b", "Bob B", "2026-01-01T00:00:00Z")],
        ],
      ])
    );

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
      collaborator: "Alice",
    });

    expect(result.items.map((i) => i.name)).toEqual(["Alice Skill"]);
    expect(result.items[0].collaborators).toEqual(["Alice A"]);
  });

  it("whitlockk (contentHash collision): a skill and a command with identical bytes resolve to their OWN distinct authors", async () => {
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([
          buildInventoryRow({
            id: "ac-skill",
            componentKind: "skill",
            componentKey: "shared-bytes",
            externalComponentId: "skill::shared-bytes",
            name: "Shared Skill",
            contentHash: "same-bytes",
          }),
          buildInventoryRow({
            id: "ac-command",
            componentKind: "command",
            componentKey: "shared-bytes",
            externalComponentId: "command::shared-bytes",
            name: "Shared Command",
            contentHash: "same-bytes",
          }),
        ]),
      },
      agentComponentVersion: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            linkedVersion("skill", "shared-bytes", "same-bytes", "fp-skill"),
            linkedVersion(
              "command",
              "shared-bytes",
              "same-bytes",
              "fp-command"
            ),
          ]),
      },
    });
    mocks.resolveGitAuthors.mockResolvedValue(
      new Map([
        [
          "fp-skill",
          [gitAuthor("closedloop:u-s", "Skill Author", "2026-01-01T00:00:00Z")],
        ],
        [
          "fp-command",
          [
            gitAuthor(
              "closedloop:u-c",
              "Command Author",
              "2026-01-01T00:00:00Z"
            ),
          ],
        ],
      ])
    );

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    const byKind = new Map(result.items.map((i) => [i.kind, i]));
    expect(byKind.get("skill")?.collaborators).toEqual(["Skill Author"]);
    expect(byKind.get("command")?.collaborators).toEqual(["Command Author"]);
  });

  it("codex P2 (name collision): two distinct identities sharing a display name are NOT deduped into one", async () => {
    installDb({
      agentComponent: {
        findMany: vi
          .fn()
          .mockResolvedValue([buildInventoryRow({ contentHash: "hash-dup" })]),
      },
      agentComponentVersion: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            linkedVersion("skill", "my-skill", "hash-dup", "fp-dup"),
          ]),
      },
    });
    mocks.resolveGitAuthors.mockResolvedValue(
      new Map([
        [
          "fp-dup",
          [
            gitAuthor("closedloop:u-1", "John Smith", "2026-01-01T00:00:00Z"),
            gitAuthor("closedloop:u-2", "John Smith", "2026-01-05T00:00:00Z"),
          ],
        ],
      ])
    );

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items[0].collaborators).toEqual(["John Smith", "John Smith"]);
  });

  it("whitlockk (N+1 / working-set): the author read is scoped to the RETURNED page, not the whole working set", async () => {
    const rows = Array.from({ length: 5 }, (_, i) =>
      buildInventoryRow({
        id: `ac-${i}`,
        componentKey: `skill-${i}`,
        externalComponentId: `skill::skill-${i}`,
        name: `Skill ${i}`,
        contentHash: `hash-${i}`,
        lastSeenAt: new Date(2026, 0, 10 - i),
      })
    );
    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue(rows) },
      agentComponentVersion: {
        findMany: vi
          .fn()
          .mockResolvedValue(
            rows.map((_, i) =>
              linkedVersion("skill", `skill-${i}`, `hash-${i}`, `fp-${i}`)
            )
          ),
      },
    });

    await agentComponentsService.listForOrg("org-1", { limit: 2, offset: 0 });

    expect(mocks.resolveGitAuthors).toHaveBeenCalledTimes(1);
    const hashes = mocks.resolveGitAuthors.mock.calls[0][2];
    expect(new Set(hashes)).toEqual(new Set(["fp-0", "fp-1"]));
  });
});

function buildWindowedUsageRow(
  agentSessionId: string,
  invocationCount: number,
  lastInvokedAt: string
) {
  return {
    agentSessionId,
    invocationCount,
    lastInvokedAt: new Date(lastInvokedAt),
    session: {
      artifactId: agentSessionId,
      artifact: { organizationId: "org-1" },
    },
  };
}

describe("agentComponentsService.listForOrg — source filter (FEA-3249)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // `source` is derived (sourceUrl ?? key), not a column, so it cannot be a
  function installTwoSources() {
    const fromRepo = buildInventoryRow({
      id: "ac-repo",
      externalComponentId: "skill::repo-skill",
      name: "Repo Skill",
      componentKey: "repo-skill",
      sourceUrl: "github.com/acme/repo",
    });
    // sourceUrl null ⇒ the label falls back to the component key.
    const fromKey = buildInventoryRow({
      id: "ac-key",
      externalComponentId: "skill::key-skill",
      name: "Key Skill",
      componentKey: "key-skill",
      sourceUrl: null,
    });
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([fromRepo, fromKey]),
      },
    });
  }

  it("filters to components whose derived source matches exactly", async () => {
    installTwoSources();

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
      source: "github.com/acme/repo",
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      id: "ac-repo",
      source: "github.com/acme/repo",
    });
  });

  it("matches the componentKey fallback when sourceUrl is null", async () => {
    installTwoSources();

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
      source: "key-skill",
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0].id).toBe("ac-key");
  });

  it("counts only the filtered set in total/hasMore (filter precedes pagination)", async () => {
    installTwoSources();

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
      source: "github.com/acme/repo",
    });

    expect(result.total).toBe(1);
    expect(result.hasMore).toBe(false);
  });

  it("does not match on a partial/substring source", async () => {
    installTwoSources();

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
      source: "github.com",
    });

    expect(result.items).toHaveLength(0);
    expect(result.total).toBe(0);
  });

  it("returns the unfiltered list when source is absent", async () => {
    installTwoSources();

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(2);
  });
});

describe("agentComponentsService.listForOrg — startDate windowing (FEA-3160)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const START = "2026-06-01T00:00:00.000Z";

  it("threads startDate into every usage-lane where clause", async () => {
    const inventoryFindMany = vi.fn().mockResolvedValue([buildInventoryRow()]);
    const usageFindMany = vi.fn().mockResolvedValue([]);
    const usageGroupBy = vi.fn().mockResolvedValue([]);
    installDb({
      agentComponent: { findMany: inventoryFindMany },
      agentComponentSessionUsage: {
        findMany: usageFindMany,
        groupBy: usageGroupBy,
      },
    });

    await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
      startDate: START,
    });

    const groupWhere = usageGroupBy.mock.calls[0]?.[0]?.where;
    expect(groupWhere?.lastInvokedAt).toEqual({ gte: new Date(START) });

    const orphanReads = orphanGroupByCalls(usageDelegate(usageGroupBy));
    expect(orphanReads).not.toHaveLength(0);
    for (const read of orphanReads) {
      expect(read.where?.lastInvokedAt).toEqual({ gte: new Date(START) });
    }
  });

  it("does NOT add a window predicate when startDate is absent (all-time)", async () => {
    const inventoryFindMany = vi.fn().mockResolvedValue([buildInventoryRow()]);
    const usageFindMany = vi.fn().mockResolvedValue([]);
    const usageGroupBy = vi.fn().mockResolvedValue([]);
    installDb({
      agentComponent: { findMany: inventoryFindMany },
      agentComponentSessionUsage: {
        findMany: usageFindMany,
        groupBy: usageGroupBy,
      },
    });

    await agentComponentsService.listForOrg("org-1", { limit: 50, offset: 0 });

    const groupWhere = usageGroupBy.mock.calls[0]?.[0]?.where;
    expect(groupWhere?.lastInvokedAt).toBeUndefined();
    const orphanReads = orphanGroupByCalls(usageDelegate(usageGroupBy));
    expect(orphanReads).not.toHaveLength(0);
    for (const read of orphanReads) {
      expect(read.where?.lastInvokedAt).toBeUndefined();
    }
  });

  it("with startDate: a component whose only usage is BEFORE the window is dropped (zero in-window)", async () => {
    const stale = buildInventoryRow({
      id: "ac-stale",
      componentKind: "skill",
      componentKey: "stale-skill",
      name: "Stale Skill",
      sessionUsages: [],
    });
    const active = buildInventoryRow({
      id: "ac-active",
      componentKind: "skill",
      componentKey: "active-skill",
      name: "Active Skill",
      sessionUsages: [
        buildWindowedUsageRow("sess-in", 8, "2026-06-15T00:00:00.000Z"),
      ],
    });

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([stale, active]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
      startDate: START,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.name).toBe("Active Skill");
    expect(result.items[0]?.invocations).toBe(8);
    expect(result.items[0]?.sessions).toBe(1);
  });

  it("with startDate: hook/config components (no usage-tracking signal) survive the window while a zero-in-window usage-trackable component is dropped", async () => {
    const hook = buildInventoryRow({
      id: "ac-hook",
      componentKind: "hook",
      componentKey: "pre-commit-hook",
      name: "Pre-commit Hook",
      sessionUsages: [],
    });
    const config = buildInventoryRow({
      id: "ac-config",
      componentKind: "config",
      componentKey: "claude-config",
      name: "Claude Config",
      sessionUsages: [],
    });
    const staleSkill = buildInventoryRow({
      id: "ac-stale-skill",
      componentKind: "skill",
      componentKey: "stale-skill",
      name: "Stale Skill",
      sessionUsages: [],
    });

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([hook, config, staleSkill]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
      startDate: START,
    });

    const names = result.items.map((i) => i.name).sort();
    expect(names).toEqual(["Claude Config", "Pre-commit Hook"]);
    const kinds = result.items.map((i) => i.kind).sort();
    expect(kinds).toEqual(["config", "hook"]);
    for (const item of result.items) {
      expect(item.invocations).toBe(0);
      expect(item.sessions).toBe(0);
    }
  });

  it("without startDate: a zero-usage component is KEPT (all-time inventory view unchanged)", async () => {
    const zeroUsage = buildInventoryRow({
      id: "ac-zero",
      componentKind: "skill",
      componentKey: "zero-skill",
      name: "Zero Usage Skill",
      sessionUsages: [],
    });

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([zeroUsage]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.name).toBe("Zero Usage Skill");
    expect(result.items[0]?.invocations).toBe(0);
  });
});

describe("agentComponentsService.listForOrg — endDate windowing (FEA-3178)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const PREV_START = "2026-04-01T00:00:00.000Z";
  const PREV_END = "2026-05-01T00:00:00.000Z";

  it("threads endDate (lte) alongside startDate (gte) into every usage-lane where clause", async () => {
    const inventoryFindMany = vi.fn().mockResolvedValue([buildInventoryRow()]);
    const usageFindMany = vi.fn().mockResolvedValue([]);
    const usageGroupBy = vi.fn().mockResolvedValue([]);
    installDb({
      agentComponent: { findMany: inventoryFindMany },
      agentComponentSessionUsage: {
        findMany: usageFindMany,
        groupBy: usageGroupBy,
      },
    });

    await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
      startDate: PREV_START,
      endDate: PREV_END,
    });

    const groupWhere = usageGroupBy.mock.calls[0]?.[0]?.where;
    expect(groupWhere?.lastInvokedAt).toEqual({
      gte: new Date(PREV_START),
      lte: new Date(PREV_END),
    });

    const orphanReads = orphanGroupByCalls(usageDelegate(usageGroupBy));
    expect(orphanReads).not.toHaveLength(0);
    for (const read of orphanReads) {
      expect(read.where?.lastInvokedAt).toEqual({
        gte: new Date(PREV_START),
        lte: new Date(PREV_END),
      });
    }
  });

  it("supports endDate WITHOUT startDate (upper bound only ⇒ lte only)", async () => {
    const inventoryFindMany = vi.fn().mockResolvedValue([buildInventoryRow()]);
    const usageGroupBy = vi.fn().mockResolvedValue([]);
    installDb({
      agentComponent: { findMany: inventoryFindMany },
      agentComponentSessionUsage: {
        findMany: vi.fn().mockResolvedValue([]),
        groupBy: usageGroupBy,
      },
    });

    await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
      endDate: PREV_END,
    });

    const groupWhere = usageGroupBy.mock.calls[0]?.[0]?.where;
    expect(groupWhere?.lastInvokedAt).toEqual({ lte: new Date(PREV_END) });
  });

  it("does NOT add any window predicate when both bounds are absent (all-time)", async () => {
    const inventoryFindMany = vi.fn().mockResolvedValue([buildInventoryRow()]);
    const usageGroupBy = vi.fn().mockResolvedValue([]);
    installDb({
      agentComponent: { findMany: inventoryFindMany },
      agentComponentSessionUsage: {
        findMany: vi.fn().mockResolvedValue([]),
        groupBy: usageGroupBy,
      },
    });

    await agentComponentsService.listForOrg("org-1", { limit: 50, offset: 0 });

    const groupWhere = usageGroupBy.mock.calls[0]?.[0]?.where;
    expect(groupWhere?.lastInvokedAt).toBeUndefined();
  });

  it("with a bounded [start,end] window: a component with zero in-window usage is dropped", async () => {
    const stale = buildInventoryRow({
      id: "ac-stale",
      componentKind: "skill",
      componentKey: "stale-skill",
      name: "Stale Skill",
      sessionUsages: [],
    });
    const active = buildInventoryRow({
      id: "ac-active",
      componentKind: "skill",
      componentKey: "active-skill",
      name: "Active Skill",
      sessionUsages: [
        buildWindowedUsageRow("sess-prev", 5, "2026-04-15T00:00:00.000Z"),
      ],
    });

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([stale, active]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
      startDate: PREV_START,
      endDate: PREV_END,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.name).toBe("Active Skill");
    expect(result.items[0]?.invocations).toBe(5);
    expect(result.items[0]?.sessions).toBe(1);
  });
});

function buildSessionDetailRow(
  artifactId: string,
  linesAdded: number | null,
  linesRemoved: number | null,
  estimatedCost: number
) {
  return { artifactId, linesAdded, linesRemoved, estimatedCost };
}

describe("agentComponentsService.listForOrg — locPerDollar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("computes locPerDollar = (linesAdded+linesRemoved) / summed cost across the component's sessions", async () => {
    const row = buildInventoryRow({
      id: "ac-kloc",
      componentKind: "subagent",
      componentKey: "my-subagent",
      sessionUsages: [buildUsageRow("sess-1", 4), buildUsageRow("sess-2", 6)],
    });
    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([row]) },
      sessionDetail: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            buildSessionDetailRow("sess-1", 700, 200, 1.5),
            buildSessionDetailRow("sess-2", 80, 20, 0.5),
          ]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.locPerDollar).toBeCloseTo(500, 6);
  });

  it("counts a session's LOC + cost exactly once even when it has multiple usage rows (no double-count)", async () => {
    const row = buildInventoryRow({
      id: "ac-dedup",
      componentKind: "subagent",
      componentKey: "dedup-subagent",
      sessionUsages: [buildUsageRow("sess-1", 3), buildUsageRow("sess-1", 2)],
    });
    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([row]) },
      sessionDetail: {
        findMany: vi
          .fn()
          .mockResolvedValue([buildSessionDetailRow("sess-1", 400, 100, 1)]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items[0]?.locPerDollar).toBeCloseTo(500, 6);
  });

  it("returns locPerDollar=null when the sessions' summed cost is 0 (no divide-by-zero, no fabricated number)", async () => {
    const row = buildInventoryRow({
      id: "ac-zero-cost",
      componentKind: "subagent",
      componentKey: "free-subagent",
      sessionUsages: [buildUsageRow("sess-1", 5)],
    });
    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([row]) },
      sessionDetail: {
        findMany: vi
          .fn()
          .mockResolvedValue([buildSessionDetailRow("sess-1", 500, 0, 0)]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items[0]?.locPerDollar).toBeNull();
  });

  it("returns locPerDollar=null when the sessions produced no measurable lines", async () => {
    const row = buildInventoryRow({
      id: "ac-no-loc",
      componentKind: "subagent",
      componentKey: "no-loc-subagent",
      sessionUsages: [buildUsageRow("sess-1", 5)],
    });
    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([row]) },
      sessionDetail: {
        findMany: vi
          .fn()
          .mockResolvedValue([buildSessionDetailRow("sess-1", 0, 0, 2)]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items[0]?.locPerDollar).toBeNull();
  });

  it("returns locPerDollar=null for a component whose sessions have no SessionDetail LOC/cost rows", async () => {
    const row = buildInventoryRow({
      id: "ac-missing",
      componentKind: "subagent",
      componentKey: "missing-subagent",
      sessionUsages: [buildUsageRow("sess-1", 5)],
    });
    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([row]) },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items[0]?.locPerDollar).toBeNull();
  });

  it("returns locPerDollar=null for a non-verifiable kind (mcp) despite real LOC + cost", async () => {
    const row = buildInventoryRow({
      id: "ac-mcp",
      componentKind: "mcp",
      componentKey: "mcp__some__tool",
      sessionUsages: [buildUsageRow("sess-1", 4)],
    });
    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([row]) },
      sessionDetail: {
        findMany: vi
          .fn()
          .mockResolvedValue([buildSessionDetailRow("sess-1", 800, 200, 2)]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.kind).toBe("mcp");
    expect(result.items[0]?.locPerDollar).toBeNull();
  });

  it.each(["skill", "command"] as const)(
    "returns locPerDollar=null for %s (session-level attribution, not component-level) despite real LOC + cost",
    async (componentKind) => {
      const row = buildInventoryRow({
        id: `ac-${componentKind}`,
        componentKind,
        componentKey: `my-${componentKind}`,
        sessionUsages: [buildUsageRow("sess-1", 4)],
      });
      installDb({
        agentComponent: { findMany: vi.fn().mockResolvedValue([row]) },
        sessionDetail: {
          findMany: vi
            .fn()
            .mockResolvedValue([buildSessionDetailRow("sess-1", 800, 200, 2)]),
        },
      });

      const result = await agentComponentsService.listForOrg("org-1", {
        limit: 50,
        offset: 0,
      });

      expect(result.items).toHaveLength(1);
      expect(result.items[0]?.kind).toBe(componentKind);
      expect(result.items[0]?.locPerDollar).toBeNull();
    }
  );

  it("scopes the SessionDetail LOC/cost lookup to the org via the parent artifact", async () => {
    const sessionDetailFindMany = vi.fn().mockResolvedValue([]);
    const row = buildInventoryRow({
      id: "ac-scope",
      sessionUsages: [buildUsageRow("sess-1", 1)],
    });
    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([row]) },
      sessionDetail: { findMany: sessionDetailFindMany },
    });

    await agentComponentsService.listForOrg("org-1", { limit: 50, offset: 0 });

    const where = sessionDetailFindMany.mock.calls[0]?.[0]?.where;
    expect(where?.artifact).toMatchObject({ organizationId: "org-1" });
  });

  it("FEA-3750: a subagent (mixed-case FK-linked usage) reports a real non-zero locPerDollar", async () => {
    const row = buildInventoryRow({
      id: "ac-explore",
      componentKind: "subagent",
      componentKey: "Explore",
      name: "Explore",
      harness: null,
      sessionUsages: [
        buildUsageRow("sess-a", 3, "org-1", null, "claude"),
        buildUsageRow("sess-b", 2, "org-1", null, "claude"),
      ],
    });
    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([row]) },
      sessionDetail: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            buildSessionDetailRow("sess-a", 700, 200, 1.5),
            buildSessionDetailRow("sess-b", 80, 20, 0.5),
          ]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.kind).toBe("subagent");
    expect(result.items[0]?.locPerDollar).toBeCloseTo(500, 6);
  });

  it("FEA-3750: a subagent surfaced only as orphan (null-FK) usage still reports a real non-zero locPerDollar", async () => {
    installDb(
      {
        agentComponent: { findMany: vi.fn().mockResolvedValue([]) },
        sessionDetail: {
          findMany: vi
            .fn()
            .mockResolvedValue([buildSessionDetailRow("sess-a", 400, 100, 1)]),
        },
      },
      [
        {
          agentSessionId: "sess-a",
          componentKind: "subagent",
          componentKey: "code-review",
          harness: "claude",
          invocationCount: 4,
          firstInvokedAt: new Date("2026-03-01T00:00:00.000Z"),
          lastInvokedAt: new Date("2026-03-05T00:00:00.000Z"),
        },
      ]
    );

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.kind).toBe("subagent");
    expect(result.items[0]?.locPerDollar).toBeCloseTo(500, 6);
  });
});

describe("agentComponentsService.getDetailForOrg", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByArtifactIds.mockResolvedValue([]);
  });

  it("returns null (404) when no inventory rows match the slug", async () => {
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::nonexistent"
    );

    expect(result).toBeNull();
  });

  it("returns null for an invalid slug format (no :: separator)", async () => {
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "invalid-slug-no-separator"
    );

    expect(result).toBeNull();
  });

  it("includes all compute targets in provenance[]", async () => {
    const detailRow1 = {
      id: "ac-1",
      computeTargetId: "target-1",
      componentKind: "skill",
      componentKey: "my-skill",
      externalComponentId: "skill::my-skill",
      harness: "claude",
      name: "My Skill",
      sourceUrl: null,
      installPath: "/home/user/.skills/my-skill",
      scope: "user",
      projectPath: null,
      description: "A test skill",
      firstSeenAt: new Date("2026-01-01"),
      lastSeenAt: new Date("2026-01-10"),
      computeTarget: buildComputeTarget("target-1", "user-1"),
      sessionUsages: [],
    };
    const detailRow2 = {
      ...detailRow1,
      id: "ac-2",
      computeTargetId: "target-2",
      installPath: "/home/user2/.skills/my-skill",
      scope: "project",
      computeTarget: buildComputeTarget("target-2", "user-2", {
        id: "user-2",
        firstName: "Bob",
        lastName: null,
        email: "bob@example.com",
      }),
      sessionUsages: [],
    };

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([detailRow1, detailRow2]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::my-skill"
    );

    expect(result).not.toBeNull();
    expect(result?.provenance).toHaveLength(2);
    const provenanceIds = result?.provenance.map((p) => p.computeTargetId);
    expect(provenanceIds).toContain("target-1");
    expect(provenanceIds).toContain("target-2");
  });

  it("keeps the legacy aggregate when no exact invocation rows exist", async () => {
    const detailRow = buildInventoryRow({
      sessionUsages: [buildUsageRow("session-legacy", 7)],
    });
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([detailRow]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::my-skill"
    );

    expect(result?.invocations).toBe(7);
    expect(result?.invocationRows).toEqual({
      items: [],
      total: 0,
      hasMore: false,
      unmatchedCount: 0,
      ambiguousCount: 0,
    });
  });

  it("returns a bounded active-generation invocation page with exact evidence and scoped identity fallback", async () => {
    const invocationFindMany = vi.fn().mockResolvedValue([
      {
        id: "invocation-row-1",
        externalInvocationId: "external-invocation-1",
        sourceSessionId: "source-session-1",
        childSessionId: "child-session-1",
        parentExternalInvocationId: "parent-invocation-1",
        externalAgentId: "external-agent-1",
        componentKind: AgentComponentInvocationKind.Skill,
        componentKey: "my-skill",
        rawName: "My Skill",
        normalizedName: "my-skill",
        relationship: AgentComponentInvocationRelationship.ChildSession,
        invokedAt: new Date("2026-01-10T12:30:00.000Z"),
        sequence: 4,
        anchor: {
          kind: AgentComponentInvocationAnchorKind.Agent,
          agentId: "agent-row-1",
          externalAgentId: "anchor-external-agent-1",
          transcriptFileId: "agent-transcript-1",
        },
        providerInvocationId: "provider-invocation-1",
        attributionStatus: AgentComponentInvocationAttributionStatus.Unmatched,
        evidenceClass: AgentComponentInvocationEvidenceClass.RepositoryCommit,
        definitionHash: "definition-hash-1",
        normalizerContractVersion: 1,
        definitionVersionId: "definition-version-1",
        sourceOccurrenceId: "source-occurrence-1",
        sourcePath: "skills/my-skill/SKILL.md",
        sourceModifiedAt: new Date("2026-01-09T10:00:00.000Z"),
        capturedAt: new Date("2026-01-10T12:00:00.000Z"),
        repositoryFullName: "closedloop-ai/closedloop-ai",
        repositoryCommit: "abc123",
        packId: "pack-1",
        branchName: "feat/fea-3294",
        generation: {
          agentSessionId: "session-cloud-1",
          session: { externalSessionId: "external-session-1" },
        },
      },
    ]);
    const sourceOccurrenceFindMany = vi.fn().mockResolvedValue([
      {
        id: "source-occurrence-1",
        occurrenceType: SourceOccurrenceType.Repository,
        accessState: SourceAccessState.Accessible,
        repoFullName: "closedloop-ai/closedloop-ai",
        repoPath: "skills/my-skill/SKILL.md",
        repoCommit: "abc123",
        computeTargetId: null,
        localPath: null,
        packId: null,
        firstSeenAt: new Date("2026-01-09T10:00:00.000Z"),
        lastSeenAt: new Date("2026-01-10T12:00:00.000Z"),
      },
    ]);
    const invocationGroupBy = vi.fn().mockResolvedValue([
      {
        attributionStatus: AgentComponentInvocationAttributionStatus.Matched,
        _count: { _all: 4 },
      },
      {
        attributionStatus: AgentComponentInvocationAttributionStatus.Unmatched,
        _count: { _all: 2 },
      },
      {
        attributionStatus: AgentComponentInvocationAttributionStatus.Ambiguous,
        _count: { _all: 3 },
      },
      {
        attributionStatus: AgentComponentInvocationAttributionStatus.Unresolved,
        _count: { _all: 1 },
      },
    ]);
    installDb({
      agentComponent: {
        findMany: vi
          .fn()
          .mockResolvedValue([buildInventoryRow({ id: "component-cloud-1" })]),
      },
      agentComponentInvocation: {
        findMany: invocationFindMany,
        groupBy: invocationGroupBy,
      },
      sourceOccurrence: { findMany: sourceOccurrenceFindMany },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::my-skill"
    );

    expect(result?.invocationRows).toEqual({
      items: [
        {
          id: "invocation-row-1",
          externalInvocationId: "external-invocation-1",
          sessionId: "session-cloud-1",
          externalSessionId: "external-session-1",
          sourceSessionId: "source-session-1",
          childSessionId: "child-session-1",
          parentExternalInvocationId: "parent-invocation-1",
          externalAgentId: "external-agent-1",
          kind: AgentComponentInvocationKind.Skill,
          componentKey: "my-skill",
          rawName: "My Skill",
          normalizedName: "my-skill",
          relationship: AgentComponentInvocationRelationship.ChildSession,
          invokedAt: "2026-01-10T12:30:00.000Z",
          sequence: 4,
          anchor: {
            kind: AgentComponentInvocationAnchorKind.Agent,
            agentId: "agent-row-1",
            externalAgentId: "anchor-external-agent-1",
            transcriptFileId: "agent-transcript-1",
          },
          providerInvocationId: "provider-invocation-1",
          status: AgentComponentInvocationAttributionStatus.Unmatched,
          evidenceClass: AgentComponentInvocationEvidenceClass.RepositoryCommit,
          definitionHash: "definition-hash-1",
          normalizerContractVersion: 1,
          definitionVersionId: "definition-version-1",
          sourceOccurrence: {
            occurrenceType: SourceOccurrenceType.Repository,
            accessState: SourceAccessState.Accessible,
            repoFullName: "closedloop-ai/closedloop-ai",
            repoPath: "skills/my-skill/SKILL.md",
            repoCommit: "abc123",
            computeTargetId: null,
            localPath: null,
            packId: null,
            firstSeenAt: "2026-01-09T10:00:00.000Z",
            lastSeenAt: "2026-01-10T12:00:00.000Z",
          },
          sourcePath: "skills/my-skill/SKILL.md",
          sourceModifiedAt: "2026-01-09T10:00:00.000Z",
          capturedAt: "2026-01-10T12:00:00.000Z",
          repositoryFullName: "closedloop-ai/closedloop-ai",
          repositoryCommit: "abc123",
          packId: "pack-1",
          branchName: "feat/fea-3294",
        },
      ],
      total: 10,
      hasMore: false,
      unmatchedCount: 2,
      ambiguousCount: 3,
    });
    const expectedWhere = {
      generation: {
        activeAt: { not: null },
        completedAt: { not: null },
        session: { artifact: { organizationId: "org-1" } },
      },
      OR: [
        { agentComponentId: { in: ["component-cloud-1"] } },
        {
          agentComponentId: null,
          componentKind: AgentComponentInvocationKind.Skill,
          componentKeyNormalized: "my-skill",
        },
      ],
    };
    expect(invocationFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expectedWhere,
        take: AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS + 1,
        orderBy: [
          { invokedAt: { sort: "desc", nulls: "last" } },
          { generationId: "asc" },
          { sequence: "asc" },
          { externalInvocationId: "asc" },
          { id: "asc" },
        ],
      })
    );
    expect(invocationGroupBy).toHaveBeenCalledWith({
      by: ["attributionStatus"],
      where: expectedWhere,
      _count: { _all: true },
    });
    expect(sourceOccurrenceFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: "org-1",
          id: { in: ["source-occurrence-1"] },
        },
      })
    );
  });

  it("builds usageSessions[] with branch attribution via on-read artifact_link join", async () => {
    const sessionId = "session-abc";
    const detailRow = {
      ...detailInventoryDefaults(),
      sessionUsages: [
        {
          agentSessionId: sessionId,
          invocationCount: 8,
          session: {
            artifactId: sessionId,
            artifact: { organizationId: "org-1" },
          },
        },
      ],
    };

    const branchLinkRow = {
      sourceId: sessionId,
      metadata: {
        linkKind: "session_branch",
        branchName: "fea-2923",
      },
      target: {
        branch: { branchName: "fea-2923" },
      },
    };

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([detailRow]),
      },
      artifactLink: {
        findMany: vi.fn().mockResolvedValue([branchLinkRow]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "command::code-review"
    );

    expect(result).not.toBeNull();
    expect(result?.usageSessions).toHaveLength(1);
    expect(result?.usageSessions[0]).toMatchObject({
      sessionId,
      invocationCount: 8,
      branchName: "fea-2923",
    });
  });

  it("returns usageSessions[] with branchName=null when no branch link exists", async () => {
    const sessionId = "session-no-branch";
    const detailRow = {
      id: "ac-1",
      computeTargetId: "target-1",
      componentKind: "skill",
      componentKey: "my-skill",
      externalComponentId: "skill::my-skill",
      harness: "claude",
      name: "My Skill",
      sourceUrl: null,
      installPath: null,
      scope: null,
      projectPath: null,
      description: null,
      firstSeenAt: new Date("2026-01-01"),
      lastSeenAt: new Date("2026-01-10"),
      computeTarget: buildComputeTarget("target-1", "user-1"),
      sessionUsages: [
        {
          agentSessionId: sessionId,
          invocationCount: 3,
          session: {
            artifactId: sessionId,
            artifact: { organizationId: "org-1" },
          },
        },
      ],
    };

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([detailRow]),
      },
      artifactLink: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::my-skill"
    );

    expect(result?.usageSessions[0]?.branchName).toBeNull();
    expect(result?.usageSessions[0]?.invocationCount).toBe(3);
  });

  it("FEA-2923: attaches versionHash from the winning usage row, null for sessions with no match", async () => {
    const stampedSession = "session-stamped";
    const unstampedSession = "session-unstamped";
    const detailRow = {
      id: "ac-1",
      computeTargetId: "target-1",
      componentKind: "skill",
      componentKey: "my-skill",
      externalComponentId: "skill::my-skill",
      harness: "claude",
      name: "My Skill",
      sourceUrl: null,
      installPath: null,
      scope: null,
      projectPath: null,
      description: null,
      firstSeenAt: new Date("2026-01-01"),
      lastSeenAt: new Date("2026-01-10"),
      computeTarget: buildComputeTarget("target-1", "user-1"),
      sessionUsages: [
        {
          agentSessionId: stampedSession,
          invocationCount: 5,
          session: {
            artifactId: stampedSession,
            artifact: { organizationId: "org-1" },
          },
        },
        {
          agentSessionId: unstampedSession,
          invocationCount: 2,
          session: {
            artifactId: unstampedSession,
            artifact: { organizationId: "org-1" },
          },
        },
      ],
    };

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([detailRow]),
      },
      artifactLink: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      agentComponentSessionUsage: {
        findMany: vi.fn().mockImplementation((args?: FindManyArgs) =>
          isVersionAttributionRead(args)
            ? Promise.resolve([
                {
                  agentSessionId: stampedSession,
                  componentVersionHash: "hash-abc123",
                  definitionVersionId: null,
                  lastInvokedAt: new Date("2026-01-10"),
                  id: "u-stamped",
                },
              ])
            : Promise.resolve([])
        ),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::my-skill"
    );

    expect(result?.usageSessions).toHaveLength(2);
    const byId = new Map(
      (result?.usageSessions ?? []).map((u) => [u.sessionId, u])
    );
    expect(byId.get(stampedSession)?.versionHash).toBe("hash-abc123");
    expect(byId.get(unstampedSession)?.versionHash).toBeNull();
  });

  it("FEA-2990: splits one session's usage per-event branch, overriding the session-level link", async () => {
    const sessionId = "session-multi-branch";
    const detailRow = {
      ...detailInventoryDefaults(),
      componentKind: "tool",
      componentKey: "Bash",
      externalComponentId: "tool::Bash",
      name: "Bash",
      sessionUsages: [
        {
          agentSessionId: sessionId,
          invocationCount: 4,
          gitBranch: "feat/a",
          session: {
            artifactId: sessionId,
            artifact: { organizationId: "org-1" },
          },
        },
        {
          agentSessionId: sessionId,
          invocationCount: 9,
          gitBranch: "feat/b",
          session: {
            artifactId: sessionId,
            artifact: { organizationId: "org-1" },
          },
        },
      ],
    };

    const branchLinkRow = {
      sourceId: sessionId,
      metadata: {
        linkKind: "session_branch",
        branchName: "session-level-stale",
      },
      target: { branch: { branchName: "session-level-stale" } },
    };

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([detailRow]),
      },
      artifactLink: {
        findMany: vi.fn().mockResolvedValue([branchLinkRow]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "tool::Bash"
    );

    expect(result).not.toBeNull();
    expect(result?.usageSessions).toHaveLength(2);
    const byBranch = new Map(
      result?.usageSessions.map((u) => [u.branchName, u.invocationCount])
    );
    expect(byBranch.get("feat/a")).toBe(4);
    expect(byBranch.get("feat/b")).toBe(9);
    expect(byBranch.has("session-level-stale")).toBe(false);
    expect(result?.invocations).toBe(13);
  });

  it("FEA-2990: a branch-less ('' sentinel) usage bucket falls back to the session-level SessionBranch link", async () => {
    const sessionId = "session-legacy";
    const detailRow = {
      id: "ac-1",
      computeTargetId: "target-1",
      componentKind: "tool",
      componentKey: "Bash",
      externalComponentId: "tool::Bash",
      harness: "codex",
      name: "Bash",
      sourceUrl: null,
      installPath: null,
      scope: null,
      projectPath: null,
      description: null,
      firstSeenAt: new Date("2026-01-01"),
      lastSeenAt: new Date("2026-01-10"),
      computeTarget: buildComputeTarget("target-1", "user-1"),
      sessionUsages: [
        {
          agentSessionId: sessionId,
          invocationCount: 6,
          gitBranch: "",
          session: {
            artifactId: sessionId,
            artifact: { organizationId: "org-1" },
          },
        },
      ],
    };

    const branchLinkRow = {
      sourceId: sessionId,
      metadata: {
        linkKind: "session_branch",
        branchName: "legacy-branch",
      },
      target: { branch: { branchName: "legacy-branch" } },
    };

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([detailRow]),
      },
      artifactLink: {
        findMany: vi.fn().mockResolvedValue([branchLinkRow]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "tool::Bash"
    );

    expect(result?.usageSessions).toHaveLength(1);
    expect(result?.usageSessions[0]).toMatchObject({
      sessionId,
      invocationCount: 6,
      branchName: "legacy-branch",
    });
  });

  it("FEA-2990: merges the '' fallback bucket into a real per-event bucket of the same branch (no double-count)", async () => {
    const sessionId = "session-collide";
    const detailRow = {
      ...detailInventoryDefaults(),
      componentKind: "tool",
      componentKey: "Bash",
      externalComponentId: "tool::Bash",
      name: "Bash",
      sessionUsages: [
        {
          agentSessionId: sessionId,
          invocationCount: 5,
          gitBranch: "feat/x",
          session: {
            artifactId: sessionId,
            artifact: { organizationId: "org-1" },
          },
        },
        {
          agentSessionId: sessionId,
          invocationCount: 2,
          gitBranch: "",
          session: {
            artifactId: sessionId,
            artifact: { organizationId: "org-1" },
          },
        },
      ],
    };

    const branchLinkRow = {
      sourceId: sessionId,
      metadata: {
        linkKind: "session_branch",
        branchName: "feat/x",
      },
      target: { branch: { branchName: "feat/x" } },
    };

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([detailRow]),
      },
      artifactLink: {
        findMany: vi.fn().mockResolvedValue([branchLinkRow]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "tool::Bash"
    );

    expect(result).not.toBeNull();
    expect(result?.usageSessions).toHaveLength(1);
    expect(result?.usageSessions[0]).toMatchObject({
      sessionId,
      branchName: "feat/x",
      invocationCount: 7,
    });
  });

  it("returns the detail with id matching the first inventory row", async () => {
    const detailRow = {
      id: "canonical-uuid-1",
      computeTargetId: "target-1",
      componentKind: "mcp",
      componentKey: "my-mcp",
      externalComponentId: "mcp::my-mcp",
      harness: "claude",
      name: "My MCP",
      sourceUrl: "https://example.com/mcp",
      installPath: null,
      scope: null,
      projectPath: null,
      description: "Test MCP server",
      firstSeenAt: new Date("2026-02-01"),
      lastSeenAt: new Date("2026-02-15"),
      computeTarget: buildComputeTarget("target-1", "user-1"),
      sessionUsages: [],
    };

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([detailRow]),
      },
      artifactLink: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "mcp::my-mcp"
    );

    expect(result?.id).toBe("canonical-uuid-1");
    expect(result?.name).toBe("My MCP");
    expect(result?.kind).toBe("mcp");
    expect(result?.firstSeenAt).toBe("2026-02-01T00:00:00.000Z");
    expect(result?.lastSeenAt).toBe("2026-02-15T00:00:00.000Z");
  });

  it("populates sessionsTab from the usage→session join (FEA-2923: not hardcoded [])", async () => {
    const sessionId = "session-sessions-tab";
    const detailRow = {
      ...detailInventoryDefaults(),
      sessionUsages: [
        {
          agentSessionId: sessionId,
          invocationCount: 5,
          session: {
            artifactId: sessionId,
            artifact: { organizationId: "org-1" },
          },
        },
      ],
    };

    const sessionSummary = { id: sessionId, name: "Code Review Session" };
    mocks.listByArtifactIds.mockResolvedValue([sessionSummary]);

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([detailRow]),
      },
      artifactLink: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "command::code-review"
    );

    expect(mocks.listByArtifactIds).toHaveBeenCalledWith(
      "org-1",
      [sessionId],
      AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS
    );
    expect(result?.sessionsTab).toHaveLength(1);
    expect(result?.sessionsTab[0]).toMatchObject({ id: sessionId });
  });

  it("rolls up ORPHAN-FK child usage into a plugin detail's invocations/sessions/sessionsTab (FEA-4337)", async () => {
    const pluginDetailRow = {
      id: "ac-plugin-rtk",
      computeTargetId: "target-1",
      componentKind: "plugin",
      componentKey: "rtk",
      externalComponentId: "plugin::rtk",
      harness: "claude",
      name: "RTK",
      sourceUrl: null,
      installPath: null,
      packId: "rtk",
      scope: null,
      projectPath: null,
      description: null,
      firstSeenAt: new Date("2026-01-01"),
      lastSeenAt: new Date("2026-01-10"),
      computeTarget: buildComputeTarget("target-1", "user-1"),
      sessionUsages: [],
    };
    const childInventoryRow = {
      componentKind: "command",
      componentKey: "git-status",
      packId: "rtk",
    };

    const childUsage = [
      {
        agentSessionId: "sess-a",
        componentKind: "command",
        componentKey: "git-status",
        invocationCount: 4,
      },
      {
        agentSessionId: "sess-b",
        componentKind: "command",
        componentKey: "git-status",
        invocationCount: 1,
      },
    ];
    const usageFindMany = vi
      .fn()
      .mockImplementation(({ where }: { where: Record<string, unknown> }) => {
        if (where.componentKind && where.agentComponentId === undefined) {
          return Promise.resolve(childUsage);
        }
        return Promise.resolve([]);
      });
    const inventoryFindMany = vi
      .fn()
      .mockImplementation(({ where }: { where?: Record<string, unknown> }) => {
        if (where?.componentKind && where?.packId) {
          return Promise.resolve([childInventoryRow]);
        }
        return Promise.resolve([pluginDetailRow]);
      });

    mocks.listByArtifactIds.mockResolvedValue([
      { id: "sess-a" },
      { id: "sess-b" },
    ]);

    installDb({
      agentComponent: {
        findMany: inventoryFindMany,
      },
      agentComponentSessionUsage: {
        findMany: usageFindMany,
      },
      artifactLink: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "plugin::rtk"
    );

    expect(result).not.toBeNull();
    expect(result?.kind).toBe("plugin");
    expect(result?.invocations).toBe(5);
    expect(result?.sessions).toBe(2);
    expect(mocks.listByArtifactIds).toHaveBeenCalledWith(
      "org-1",
      ["sess-a", "sess-b"],
      AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS
    );
    expect(result?.sessionsTab).toHaveLength(2);
  });

  it("resolves an orphan-only (used-but-not-inventoried) component to a synthetic detail instead of 404 (#2613)", async () => {
    const sessionId = "session-orphan-only";
    mocks.listByArtifactIds.mockResolvedValue([{ id: sessionId }]);

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      agentComponentSessionUsage: {
        findMany: vi.fn().mockResolvedValue([
          {
            agentSessionId: sessionId,
            invocationCount: 9,
            harness: "codex",
          },
        ]),
      },
      artifactLink: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::used-only-skill"
    );

    expect(result).not.toBeNull();
    expect(result?.kind).toBe("skill");
    expect(result?.id).toBe(
      encodeComponentSlug("skill", "used-only-skill", null)
    );
    expect(result?.harness).toBe("codex");
    expect(result?.invocations).toBe(9);
    expect(result?.sessions).toBe(1);
    expect(result?.usageSessions).toHaveLength(1);
    expect(result?.usageSessions[0]).toMatchObject({
      sessionId,
      invocationCount: 9,
    });
    expect(mocks.listByArtifactIds).toHaveBeenCalledWith(
      "org-1",
      [sessionId],
      AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS
    );
    expect(result?.sessionsTab).toHaveLength(1);
    expect(result?.provenance).toHaveLength(0);
    expect(result?.computeTargetIds).toHaveLength(0);
  });

  it("whitlockk (orphan authors): an orphan-only detail carries the authors from its usage's definitionVersionId lineage, not an empty set", async () => {
    const sessionId = "session-orphan-authored";
    mocks.listByArtifactIds.mockResolvedValue([{ id: sessionId }]);

    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([]) },
      agentComponentSessionUsage: {
        findMany: vi.fn().mockResolvedValue([
          {
            agentSessionId: sessionId,
            invocationCount: 5,
            harness: "claude",
            gitBranch: "",
            definitionVersionId: "dv-orphan",
          },
        ]),
      },
      definitionVersion: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: "dv-orphan", definitionHash: "fp-orphan" },
          ]),
      },
      artifactLink: { findMany: vi.fn().mockResolvedValue([]) },
    });

    mocks.resolveGitAuthors.mockResolvedValue(
      new Map([
        [
          "fp-orphan",
          [gitAuthor("closedloop:u-o", "Orin Orphan", "2026-01-01T00:00:00Z")],
        ],
      ])
    );

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::orphan-authored-skill"
    );

    expect(result).not.toBeNull();
    expect(result?.collaborators).toEqual(["Orin Orphan"]);
    expect(result?.owner).toBe("Orin Orphan");
  });

  it("whitlockk (no 20-row cap): the detail authors set includes an author from a revision beyond the 20-row prompt-history cap", async () => {
    const inventoryRow = buildInventoryRow({ contentHash: "hash-current" });
    const versionRows = Array.from({ length: 25 }, (_, i) => ({
      componentKind: "skill",
      componentKey: "my-skill",
      contentHash: `hash-${i}`,
      source: "repo",
      format: "md",
      firstSeenAt: new Date(`2026-01-01T00:00:0${i % 10}Z`),
      content: `# rev ${i}`,
      definitionVersion: {
        definitionHash: `fp-${i}`,
        normalizerContractVersion: 1,
        content: `# rev ${i}`,
      },
    }));
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([inventoryRow]),
      },
      agentComponentVersion: {
        findMany: vi.fn().mockResolvedValue(versionRows),
      },
    });
    mocks.resolveGitAuthors.mockResolvedValue(
      new Map([
        [
          "fp-24",
          [gitAuthor("closedloop:u-late", "Lena Late", "2026-02-01T00:00:00Z")],
        ],
      ])
    );

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::my-skill"
    );

    expect(result?.collaborators).toEqual(["Lena Late"]);
  });

  it("names a plugin-scope definition's git authors on its detail", async () => {
    installDb({
      agentComponent: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            buildInventoryRow({ contentHash: "hash-1", scope: "plugin" }),
          ]),
      },
      agentComponentVersion: {
        findMany: vi.fn().mockResolvedValue([
          {
            componentKind: "skill",
            componentKey: "my-skill",
            contentHash: "hash-1",
            source: "repo",
            format: "md",
            firstSeenAt: new Date("2026-01-01T00:00:00Z"),
            content: "# rev 1",
            definitionVersion: {
              definitionHash: "fp-1",
              normalizerContractVersion: 1,
              content: "# rev 1",
            },
          },
        ]),
      },
    });
    mocks.resolveGitAuthors.mockResolvedValue(
      new Map([
        ["fp-1", [gitAuthor("closedloop:u-1", "Ada", "2026-01-01T00:00:00Z")]],
      ])
    );

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::my-skill"
    );

    expect(result?.collaborators).toEqual(["Ada"]);
  });

  it("derives harness='both' for an orphan-only detail when usage rows disagree", async () => {
    const sessionA = "session-orphan-claude";
    const sessionB = "session-orphan-codex";
    mocks.listByArtifactIds.mockResolvedValue([
      { id: sessionA },
      { id: sessionB },
    ]);

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      agentComponentSessionUsage: {
        findMany: vi.fn().mockResolvedValue([
          { agentSessionId: sessionA, invocationCount: 2, harness: "claude" },
          { agentSessionId: sessionB, invocationCount: 3, harness: "codex" },
        ]),
      },
      artifactLink: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::mixed-harness-skill"
    );

    expect(result).not.toBeNull();
    expect(result?.harness).toBe("both");
  });

  it("falls back to harness='claude' for an orphan-only detail when rows leave harness unset", async () => {
    const sessionId = "session-orphan-null-harness";
    mocks.listByArtifactIds.mockResolvedValue([{ id: sessionId }]);

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      agentComponentSessionUsage: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { agentSessionId: sessionId, invocationCount: 4, harness: null },
          ]),
      },
      artifactLink: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::null-harness-skill"
    );

    expect(result).not.toBeNull();
    expect(result?.harness).toBe("claude");
  });

  it("FEA-3758: inventory-present detail attributes harness from the sessions it ran in (subagent used only in Codex)", async () => {
    const row = buildInventoryRow({
      id: "ac-explorer-detail",
      componentKind: "subagent",
      componentKey: "explorer",
      name: "explorer",
      harness: null,
      sessionUsages: [
        buildUsageRow("sess-codex-a", 3, "org-1", null, "codex"),
        buildUsageRow("sess-codex-b", 4, "org-1", null, "codex"),
      ],
    });
    mocks.listByArtifactIds.mockResolvedValue([
      { id: "sess-codex-a" },
      { id: "sess-codex-b" },
    ]);

    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([row]) },
      artifactLink: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "subagent::explorer"
    );

    expect(result).not.toBeNull();
    expect(result?.harness).toBe("codex");
    expect(result?.invocations).toBe(7);
    expect(result?.sessions).toBe(2);
  });

  it("FEA-3758: inventory-present detail reports 'both' when the component ran in claude and codex sessions", async () => {
    const row = buildInventoryRow({
      id: "ac-gp-detail",
      componentKind: "subagent",
      componentKey: "general-purpose",
      name: "general-purpose",
      harness: "claude",
      sessionUsages: [
        buildUsageRow("sess-c", 1, "org-1", null, "claude"),
        buildUsageRow("sess-x", 2, "org-1", null, "codex"),
      ],
    });
    mocks.listByArtifactIds.mockResolvedValue([
      { id: "sess-c" },
      { id: "sess-x" },
    ]);

    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([row]) },
      artifactLink: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "subagent::general-purpose"
    );

    expect(result?.harness).toBe("both");
  });

  it("still 404s when there are neither inventory rows nor orphan usage", async () => {
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      agentComponentSessionUsage: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::truly-missing"
    );

    expect(result).toBeNull();
  });

  it("returns usage=0 and empty tabs for a config-kind component (honest zero, no AgentSessionEvent fabrication)", async () => {
    const configRow = {
      id: "ac-config-1",
      computeTargetId: "target-1",
      componentKind: "config",
      componentKey: "settings-json",
      externalComponentId: "config::settings-json",
      harness: "claude",
      name: "settings.json",
      sourceUrl: null,
      installPath: null,
      scope: "user",
      projectPath: null,
      description: null,
      firstSeenAt: new Date("2026-01-01"),
      lastSeenAt: new Date("2026-01-10"),
      computeTarget: buildComputeTarget("target-1", "user-1"),
      sessionUsages: [],
    };

    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([configRow]),
      },
      agentComponentSessionUsage: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "config::settings-json"
    );

    expect(result).not.toBeNull();
    expect(result?.invocations).toBe(0);
    expect(result?.sessions).toBe(0);
    expect(result?.usageSessions).toHaveLength(0);
    expect(result?.sessionsTab).toHaveLength(0);
    expect(mocks.listByArtifactIds).not.toHaveBeenCalled();
  });

  it("FEA-3750: resolves a mixed-case subagent by its lowercased slug and reports its FK-linked locPerDollar", async () => {
    const inventoryRow = {
      id: "ac-explore",
      computeTargetId: "target-1",
      componentKind: "subagent",
      componentKey: "Explore",
      externalComponentId: "subagent::Explore",
      harness: null,
      name: "Explore",
      sourceUrl: null,
      installPath: null,
      scope: null,
      projectPath: null,
      description: null,
      metadata: null,
      content: null,
      contentHash: null,
      resolvedState: "unresolved",
      firstSeenAt: new Date("2026-01-01"),
      lastSeenAt: new Date("2026-01-10"),
      computeTarget: buildComputeTarget("target-1", "user-1"),
      sessionUsages: [buildUsageRow("sess-a", 5, "org-1", null, "claude")],
    };

    const agentComponentFindMany = vi.fn(
      (args?: {
        where?: {
          OR?: {
            componentKey?: string | { equals?: string; mode?: string } | null;
          }[];
        };
      }) => {
        const or = args?.where?.OR;
        if (!Array.isArray(or)) {
          return [inventoryRow];
        }
        for (const arm of or) {
          const ck = arm.componentKey;
          if (
            ck &&
            typeof ck === "object" &&
            typeof ck.equals === "string" &&
            ck.mode === "insensitive" &&
            ck.equals.toLowerCase() === inventoryRow.componentKey.toLowerCase()
          ) {
            return [inventoryRow];
          }
          if (typeof ck === "string" && ck === inventoryRow.componentKey) {
            return [inventoryRow];
          }
        }
        return [];
      }
    );

    installDb({
      agentComponent: { findMany: agentComponentFindMany },
      sessionDetail: {
        findMany: vi.fn(async (args?: { select?: Record<string, unknown> }) =>
          args?.select?.estimatedCost === true &&
          args?.select?.artifact === undefined
            ? [buildSessionDetailRow("sess-a", 700, 300, 2)]
            : []
        ),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      encodeComponentSlug("subagent", "Explore", null)
    );

    expect(result).not.toBeNull();
    expect(result?.kind).toBe("subagent");
    expect(result?.sessions).toBe(1);
    expect(result?.invocations).toBe(5);
    expect(result?.locPerDollar).toBeCloseTo(500, 6);
  });
});

describe("getDetailForOrg — F1 resolvedState (FEA-3290)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByArtifactIds.mockResolvedValue([]);
  });

  it("surfaces the DB resolvedState verbatim for a resolved component", async () => {
    installDb({
      agentComponent: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            buildInventoryRow({ resolvedState: "resolved" }),
          ]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::my-skill"
    );

    expect(result?.resolvedState).toBe("resolved");
  });

  it("defaults resolvedState to unresolved for a legacy/name-only row (never promoted to resolved)", async () => {
    installDb({
      agentComponent: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            buildInventoryRow({ resolvedState: "unresolved" }),
          ]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::my-skill"
    );

    expect(result?.resolvedState).toBe("unresolved");
  });

  it("AC-5: NEVER collapses inaccessible into missing — an inaccessible device row wins over a missing sibling", async () => {
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([
          buildInventoryRow({
            id: "ac-missing",
            computeTargetId: "target-missing",
            resolvedState: "missing",
          }),
          buildInventoryRow({
            id: "ac-inaccessible",
            computeTargetId: "target-inaccessible",
            computeTarget: buildComputeTarget("target-inaccessible", "user-2"),
            resolvedState: "inaccessible",
          }),
        ]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::my-skill"
    );

    expect(result?.resolvedState).toBe("inaccessible");
    expect(result?.resolvedState).not.toBe("missing");
  });

  it("AC-5: a resolved device row wins over inaccessible/missing siblings (org honestly knows the definition)", async () => {
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([
          buildInventoryRow({
            id: "ac-inaccessible",
            computeTargetId: "target-inaccessible",
            resolvedState: "inaccessible",
          }),
          buildInventoryRow({
            id: "ac-resolved",
            computeTargetId: "target-resolved",
            computeTarget: buildComputeTarget("target-resolved", "user-3"),
            resolvedState: "resolved",
          }),
        ]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::my-skill"
    );

    expect(result?.resolvedState).toBe("resolved");
  });

  it("AC-020: an orphan-only (usage-but-no-inventory) identity is unresolved, never resolved/missing", async () => {
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      agentComponentSessionUsage: {
        findMany: vi.fn().mockResolvedValue([
          {
            agentSessionId: "session-orphan",
            invocationCount: 3,
            gitBranch: "",
            componentKind: "skill",
            componentKey: "my-skill",
            session: {
              artifactId: "session-orphan",
              artifact: { organizationId: "org-1" },
            },
          },
        ]),
        groupBy: vi.fn().mockResolvedValue([]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::my-skill"
    );

    expect(result).not.toBeNull();
    expect(result?.resolvedState).toBe("unresolved");
  });
});

describe("getDetailForOrg — F1 version definitionHash (FEA-3290)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByArtifactIds.mockResolvedValue([]);
  });

  it("surfaces definitionHash + normalizerContractVersion once a revision is linked", async () => {
    installDb({
      agentComponent: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            buildInventoryRow({ contentHash: "hash-current" }),
          ]),
      },
      agentComponentVersion: {
        findMany: vi.fn().mockResolvedValue([
          {
            contentHash: "hash-current",
            source: "repo",
            format: "md",
            firstSeenAt: new Date("2026-01-05"),
            content: "# body",
            definitionVersion: {
              definitionHash: "fp-exact-abc",
              normalizerContractVersion: 1,
              content: "# body",
            },
          },
        ]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::my-skill"
    );

    expect(result?.versions).toHaveLength(1);
    const [v] = result?.versions ?? [];
    expect(v?.hash).toBe("hash-current");
    expect(v?.definitionHash).toBe("fp-exact-abc");
    expect(v?.normalizerContractVersion).toBe(1);
  });

  it("union-fallback: an UNLINKED revision still surfaces (no version disappears pre-backfill), definitionHash omitted", async () => {
    installDb({
      agentComponent: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            buildInventoryRow({ contentHash: "hash-linked" }),
          ]),
      },
      agentComponentVersion: {
        findMany: vi.fn().mockResolvedValue([
          {
            contentHash: "hash-linked",
            source: "repo",
            format: "md",
            firstSeenAt: new Date("2026-01-06"),
            content: "# linked",
            definitionVersion: {
              definitionHash: "fp-linked",
              normalizerContractVersion: 2,
              content: "# linked",
            },
          },
          {
            contentHash: "hash-unlinked",
            source: "repo",
            format: "md",
            firstSeenAt: new Date("2026-01-04"),
            content: "# unlinked",
            definitionVersion: null,
          },
        ]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::my-skill"
    );

    expect(result?.versions).toHaveLength(2);
    const byHash = new Map((result?.versions ?? []).map((v) => [v.hash, v]));
    expect(byHash.get("hash-linked")?.definitionHash).toBe("fp-linked");
    expect(byHash.has("hash-unlinked")).toBe(true);
    expect(byHash.get("hash-unlinked")?.definitionHash).toBeUndefined();
    expect(
      byHash.get("hash-unlinked")?.normalizerContractVersion
    ).toBeUndefined();
  });

  it("AC-019: the version history read is org-scoped (organizationId in the where)", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([buildInventoryRow()]),
      },
      agentComponentVersion: { findMany },
    });

    await agentComponentsService.getDetailForOrg("org-1", "skill::my-skill");

    expect(findMany).toHaveBeenCalled();
    const arg = findMany.mock.calls[0][0];
    expect(arg.where.organizationId).toBe("org-1");
  });
});

describe("getDetailForOrg — F1 usage definitionHash + cross-org isolation (FEA-3290)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByArtifactIds.mockResolvedValue([]);
  });

  it("resolves usageSession definitionHash via the org-scoped DefinitionVersion link", async () => {
    const linkedSession = "session-linked";
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([
          buildInventoryRow({
            sessionUsages: [
              {
                agentSessionId: linkedSession,
                invocationCount: 4,
                gitBranch: "",
                session: {
                  artifactId: linkedSession,
                  artifact: { organizationId: "org-1" },
                },
              },
            ],
          }),
        ]),
      },
      agentComponentSessionUsage: {
        findMany: vi.fn().mockImplementation((args?: FindManyArgs) =>
          isVersionAttributionRead(args)
            ? Promise.resolve([
                {
                  agentSessionId: linkedSession,
                  componentVersionHash: "hash-legacy",
                  definitionVersionId: "dv-1",
                  lastInvokedAt: new Date("2026-01-10"),
                  id: "u-linked",
                },
              ])
            : Promise.resolve([])
        ),
      },
      definitionVersion: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: "dv-1", definitionHash: "fp-usage" }]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::my-skill"
    );

    const usage = (result?.usageSessions ?? []).find(
      (u) => u.sessionId === linkedSession
    );
    expect(usage?.versionHash).toBe("hash-legacy");
    expect(usage?.definitionHash).toBe("fp-usage");
  });

  it("[P1] pairs versionHash + definitionHash from ONE row for a multi-branch session (no cross-branch bleed)", async () => {
    const multiBranch = "session-multi-branch";
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([
          buildInventoryRow({
            sessionUsages: [
              {
                agentSessionId: multiBranch,
                invocationCount: 3,
                gitBranch: "feat/a",
                session: {
                  artifactId: multiBranch,
                  artifact: { organizationId: "org-1" },
                },
              },
              {
                agentSessionId: multiBranch,
                invocationCount: 7,
                gitBranch: "feat/b",
                session: {
                  artifactId: multiBranch,
                  artifact: { organizationId: "org-1" },
                },
              },
            ],
          }),
        ]),
      },
      agentComponentSessionUsage: {
        findMany: vi.fn().mockImplementation((args?: FindManyArgs) =>
          isVersionAttributionRead(args)
            ? Promise.resolve([
                {
                  agentSessionId: multiBranch,
                  componentVersionHash: "vh-newer",
                  definitionVersionId: "dv-b",
                  lastInvokedAt: new Date("2026-02-02"),
                  id: "u-b",
                },
                {
                  agentSessionId: multiBranch,
                  componentVersionHash: "vh-older",
                  definitionVersionId: "dv-a",
                  lastInvokedAt: new Date("2026-01-01"),
                  id: "u-a",
                },
              ])
            : Promise.resolve([])
        ),
      },
      definitionVersion: {
        findMany: vi.fn().mockResolvedValue([
          { id: "dv-a", definitionHash: "fp-a" },
          { id: "dv-b", definitionHash: "fp-b" },
        ]),
      },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::my-skill"
    );

    const usage = (result?.usageSessions ?? []).find(
      (u) => u.sessionId === multiBranch
    );
    expect(usage?.versionHash).toBe("vh-newer");
    expect(usage?.definitionHash).toBe("fp-b");
    expect(usage?.definitionHash).not.toBe("fp-a");
  });

  it("[P1] definitionHash of a version linked to a DIFFERENT org is never surfaced", async () => {
    const s = "session-x";
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([
          buildInventoryRow({
            sessionUsages: [
              {
                agentSessionId: s,
                invocationCount: 1,
                gitBranch: "",
                session: {
                  artifactId: s,
                  artifact: { organizationId: "org-1" },
                },
              },
            ],
          }),
        ]),
      },
      agentComponentSessionUsage: {
        findMany: vi.fn().mockImplementation((args?: FindManyArgs) =>
          isVersionAttributionRead(args)
            ? Promise.resolve([
                {
                  agentSessionId: s,
                  componentVersionHash: "vh",
                  definitionVersionId: "dv-foreign",
                  lastInvokedAt: new Date("2026-01-10"),
                  id: "u-x",
                },
              ])
            : Promise.resolve([])
        ),
      },
      definitionVersion: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const result = await agentComponentsService.getDetailForOrg(
      "org-1",
      "skill::my-skill"
    );

    const usage = (result?.usageSessions ?? []).find((u) => u.sessionId === s);
    expect(usage?.versionHash).toBe("vh");
    expect(usage?.definitionHash).toBeNull();
  });

  it("AC-019: the DefinitionVersion resolution is org-scoped so a foreign id is never read", async () => {
    const dvFindMany = vi
      .fn()
      .mockResolvedValue([{ id: "dv-1", definitionHash: "fp-usage" }]);
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([
          buildInventoryRow({
            sessionUsages: [
              {
                agentSessionId: "s-1",
                invocationCount: 1,
                gitBranch: "",
                session: {
                  artifactId: "s-1",
                  artifact: { organizationId: "org-1" },
                },
              },
            ],
          }),
        ]),
      },
      agentComponentSessionUsage: {
        findMany: vi.fn().mockImplementation((args?: FindManyArgs) =>
          isVersionAttributionRead(args)
            ? Promise.resolve([
                {
                  agentSessionId: "s-1",
                  componentVersionHash: "h",
                  definitionVersionId: "dv-1",
                  lastInvokedAt: new Date("2026-01-10"),
                  id: "u-s1",
                },
              ])
            : Promise.resolve([])
        ),
      },
      definitionVersion: { findMany: dvFindMany },
    });

    await agentComponentsService.getDetailForOrg("org-1", "skill::my-skill");

    expect(dvFindMany).toHaveBeenCalled();
    expect(dvFindMany.mock.calls[0][0].where.organizationId).toBe("org-1");
  });
});

describe("getSourceOccurrencesForOrg — F1 provenance read (FEA-3290)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("AC-019: filters on BOTH organizationId AND definitionVersionId in the where", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    installDb({ sourceOccurrence: { findMany } });

    await agentComponentsService.getSourceOccurrencesForOrg("org-1", "dv-99");

    expect(findMany).toHaveBeenCalled();
    const where = findMany.mock.calls[0][0].where;
    expect(where.organizationId).toBe("org-1");
    expect(where.definitionVersionId).toBe("dv-99");
  });

  it("AC-5: surfaces accessState verbatim (inaccessible never collapsed) and NEVER a definition body", async () => {
    installDb({
      sourceOccurrence: {
        findMany: vi.fn().mockResolvedValue([
          {
            occurrenceType: "repository",
            accessState: "inaccessible",
            repoFullName: "acme/private",
            repoPath: "skills/x.md",
            repoCommit: "abc123",
            computeTargetId: null,
            localPath: null,
            packId: null,
            firstSeenAt: new Date("2026-01-01"),
            lastSeenAt: new Date("2026-01-02"),
          },
        ]),
      },
    });

    const result = await agentComponentsService.getSourceOccurrencesForOrg(
      "org-1",
      "dv-1"
    );

    expect(result).toHaveLength(1);
    const [occ] = result;
    expect(occ.accessState).toBe("inaccessible");
    expect(occ.repoFullName).toBe("acme/private");
    expect(occ).not.toHaveProperty("content");
    expect(occ).not.toHaveProperty("body");
  });

  it("cross-org: a foreign org returns no occurrences (empty read)", async () => {
    installDb({
      sourceOccurrence: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    });

    const result = await agentComponentsService.getSourceOccurrencesForOrg(
      "org-2",
      "dv-1"
    );

    expect(result).toEqual([]);
  });
});

describe("agentComponentsService — list ⇄ detail usage parity (ISS-4630)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByArtifactIds.mockResolvedValue([]);
  });

  for (const kind of ["mcp", "tool", "skill"] as const) {
    it(`used-only ${kind}: list totals == detail totals for null-FK orphan usage`, async () => {
      const key = `${kind}-used-only`;
      const orphanUsage = {
        agentSessionId: `sess-${kind}`,
        componentKind: kind,
        componentKey: key,
        harness: "claude",
        invocationCount: 3,
        firstInvokedAt: new Date("2026-02-01T00:00:00.000Z"),
        lastInvokedAt: new Date("2026-02-02T00:00:00.000Z"),
        componentVersionHash: null,
        definitionVersionId: null,
        gitBranch: "",
      };

      installDb(
        { agentComponent: { findMany: vi.fn().mockResolvedValue([]) } },
        [orphanUsage]
      );
      const list = await agentComponentsService.listForOrg("org-1", {
        limit: 50,
        offset: 0,
      });
      const listRow = list.items.find((i) => i.name === key);
      expect(listRow?.invocations).toBe(3);
      expect(listRow?.sessions).toBe(1);

      installDb(
        {
          agentComponent: { findMany: vi.fn().mockResolvedValue([]) },
          agentComponentSessionUsage: {
            findMany: vi.fn().mockResolvedValue([orphanUsage]),
          },
        },
        [orphanUsage]
      );
      const detail = await agentComponentsService.getDetailForOrg(
        "org-1",
        encodeComponentSlug(kind, key, null)
      );
      expect(detail?.invocations).toBe(listRow?.invocations);
      expect(detail?.sessions).toBe(listRow?.sessions);
    });
  }

  it("FK usage whose OWN key differs from its inventory row lands on its own family (no double-count)", async () => {
    const rowX = buildInventoryRow({
      id: "ac-x",
      componentKind: "tool",
      componentKey: "update_workstream",
      name: "update_workstream",
      sessionUsages: [
        {
          agentSessionId: "sess-mismatch",
          invocationCount: 4,
          usageComponentKind: "tool",
          usageComponentKey: "other_tool",
          session: {
            artifactId: "sess-mismatch",
            artifact: { organizationId: "org-1" },
          },
        },
      ],
    });
    const rowY = buildInventoryRow({
      id: "ac-y",
      componentKind: "tool",
      componentKey: "other_tool",
      name: "other_tool",
      sessionUsages: [],
    });

    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([rowX, rowY]) },
    });
    const list = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });
    const updateRow = list.items.find((i) => i.name === "update_workstream");
    const otherRow = list.items.find((i) => i.name === "other_tool");
    expect(otherRow?.invocations).toBe(4);
    expect(otherRow?.sessions).toBe(1);
    expect(updateRow?.invocations ?? 0).toBe(0);
  });
});
