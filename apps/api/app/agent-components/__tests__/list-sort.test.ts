import {
  AgentComponentSortDir,
  AgentComponentSortKey,
} from "@repo/api/src/types/agent-component";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: { listByArtifactIds: vi.fn().mockResolvedValue([]) },
}));

import { agentComponentsService } from "../service";
import {
  buildPopulationDb,
  listQuery,
  makeInventoryRow,
  makeRollup,
  ORG_A,
  type PopulationFixtures,
  TARGET_1,
} from "./org-population-fixtures";

function installDb(fixtures: PopulationFixtures) {
  const built = buildPopulationDb(fixtures);
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(built.db)
  );
  mocks.withDb.tx.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(built.db)
  );
  return built;
}

function sortFixtures(): PopulationFixtures {
  return {
    inventory: [
      makeInventoryRow({
        id: "ac-alpha",
        componentKind: "subagent",
        componentKey: "zeta-agent",
        computeTargetId: TARGET_1,
      }),
      makeInventoryRow({
        id: "ac-beta",
        componentKind: "subagent",
        componentKey: "alpha-agent",
        computeTargetId: TARGET_1,
      }),
      makeInventoryRow({
        id: "ac-gamma",
        componentKind: "subagent",
        componentKey: "mid-agent",
        computeTargetId: TARGET_1,
        packId: "pack-mid",
      }),
    ],
    rollups: [
      makeRollup({
        agentComponentId: "ac-alpha",
        sessionId: "sess-high-loc",
        invocationCount: 1,
      }),
      makeRollup({
        agentComponentId: "ac-beta",
        sessionId: "sess-low-loc",
        invocationCount: 5,
      }),
      makeRollup({
        agentComponentId: "ac-gamma",
        sessionId: "sess-no-loc",
        invocationCount: 3,
      }),
    ],
    sessionLocCost: [
      {
        artifactId: "sess-high-loc",
        linesAdded: 1000,
        linesRemoved: 0,
        estimatedCost: 1,
      },
      {
        artifactId: "sess-low-loc",
        linesAdded: 10,
        linesRemoved: 0,
        estimatedCost: 1,
      },
    ],
  };
}

function unmeasuredFixtures(): PopulationFixtures {
  return {
    inventory: ["ac-c", "ac-a", "ac-b"].map((id) =>
      makeInventoryRow({
        id,
        componentKind: "command",
        componentKey: id,
        computeTargetId: TARGET_1,
      })
    ),
    rollups: ["ac-c", "ac-a", "ac-b"].map((id) =>
      makeRollup({ agentComponentId: id, invocationCount: 1 })
    ),
  };
}

function idsOf(items: { id: string }[]): string[] {
  return items.map((item) => item.id);
}

describe("agentComponentsService.listForOrg — sortBy coverage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("sorts by metric (LOC/$) descending, with unmeasured components last", async () => {
    installDb(sortFixtures());

    const result = await agentComponentsService.listForOrg(
      ORG_A,
      listQuery({
        sortBy: AgentComponentSortKey.Metric,
        sortDir: AgentComponentSortDir.Desc,
      })
    );

    expect(idsOf(result.items)).toEqual(["ac-alpha", "ac-beta", "ac-gamma"]);
    expect(result.items.map((item) => item.locPerDollar)).toEqual([
      1000,
      10,
      null,
    ]);
  });

  it("sorts by metric ascending (the exact reverse)", async () => {
    installDb(sortFixtures());

    const result = await agentComponentsService.listForOrg(
      ORG_A,
      listQuery({
        sortBy: AgentComponentSortKey.Metric,
        sortDir: AgentComponentSortDir.Asc,
      })
    );

    expect(idsOf(result.items)).toEqual(["ac-gamma", "ac-beta", "ac-alpha"]);
  });

  it("sorts by the DISPLAYED source (pack-first), not the raw key or invocations", async () => {
    installDb(sortFixtures());

    const result = await agentComponentsService.listForOrg(
      ORG_A,
      listQuery({
        sortBy: AgentComponentSortKey.Source,
        sortDir: AgentComponentSortDir.Asc,
      })
    );

    expect(idsOf(result.items)).toEqual(["ac-beta", "ac-gamma", "ac-alpha"]);
    expect(result.items.map((item) => item.source)).toEqual([
      "alpha-agent",
      "pack-mid",
      "zeta-agent",
    ]);
  });

  it("keeps the row-id tiebreak when every row's metric is unmeasured", async () => {
    installDb(unmeasuredFixtures());

    const [page1, page2] = [
      await agentComponentsService.listForOrg(
        ORG_A,
        listQuery({
          limit: 2,
          sortBy: AgentComponentSortKey.Metric,
          sortDir: AgentComponentSortDir.Desc,
        })
      ),
      await agentComponentsService.listForOrg(
        ORG_A,
        listQuery({
          limit: 2,
          offset: 2,
          sortBy: AgentComponentSortKey.Metric,
          sortDir: AgentComponentSortDir.Desc,
        })
      ),
    ];

    expect(idsOf(page1.items)).toEqual(["ac-a", "ac-b"]);
    expect(idsOf(page2.items)).toEqual(["ac-c"]);
  });

  it("falls back to invocation order for an unknown sort key (version-skewed caller)", async () => {
    installDb(sortFixtures());

    const result = await agentComponentsService.listForOrg(
      ORG_A,
      listQuery({
        sortBy: "not-a-column",
        sortDir: AgentComponentSortDir.Desc,
      })
    );

    expect(idsOf(result.items)).toEqual(["ac-beta", "ac-gamma", "ac-alpha"]);
  });

  it("falls back to invocation order for an inherited-key sort key, never Object.prototype", async () => {
    installDb(sortFixtures());

    const result = await agentComponentsService.listForOrg(
      ORG_A,
      listQuery({ sortBy: "toString", sortDir: AgentComponentSortDir.Desc })
    );

    expect(idsOf(result.items)).toEqual(["ac-beta", "ac-gamma", "ac-alpha"]);
  });
});
