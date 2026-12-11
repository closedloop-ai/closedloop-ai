import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
}));

vi.mock("../component-git-authors", () => ({
  resolveGitAuthorsByDefinitionHash: () => Promise.resolve(new Map()),
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
  SourceOccurrenceType: { repository: "repository", local: "local" },
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: { listByArtifactIds: vi.fn().mockResolvedValue([]) },
}));

import { rankingService } from "../ranking/service";
import { agentComponentsService } from "../service";
import {
  buildPopulationDb,
  listQuery,
  mismatchedFkKindFixtures,
  mismatchedFkSearchFixtures,
  multiVersionFamilyFixtures,
  ORG_A,
  type PopulationFixtures,
  reportedOrgFixtures,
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

describe("ISS-4635 — ranking/list population and usage parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("counts orphan (null-FK) usage, so a used component never ranks at zero", async () => {
    installDb(reportedOrgFixtures());

    const result = await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 50,
    });

    const mcp = result.items.find(
      (item) => item.slug === "mcp::mcp__closedloop__create_branch_artifact"
    );
    expect(mcp?.invocations).toBe(3);
    expect(mcp?.sessions).toBe(2);
    expect(mcp?.errorRate).toBeCloseTo(1 / 3);

    const usageOnly = result.items.find(
      (item) => item.slug === "skill::usage-only-skill"
    );
    expect(usageOnly?.invocations).toBe(7);

    expect(result.items[0]?.slug).toBe("skill::usage-only-skill");
    expect(result.items[0]?.rank).toBe(1);
    expect(result.items.map((item) => item.invocations)).toEqual([7, 3, 1, 0]);
  });

  it("ranks the same population the catalog list reports for one org", async () => {
    installDb(reportedOrgFixtures());
    const ranking = await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 200,
    });

    installDb(reportedOrgFixtures());
    const list = await agentComponentsService.listForOrg(ORG_A, listQuery());

    expect(ranking.total).toBe(list.total);
    expect([...ranking.items.map((item) => item.name)].sort()).toEqual(
      [...list.items.map((item) => item.name)].sort()
    );
    expect(ranking.total).toBe(4);

    const listInvocationsByName = new Map(
      list.items.map((item) => [item.name, item.invocations])
    );
    for (const item of ranking.items) {
      expect(item.invocations).toBe(listInvocationsByName.get(item.name));
    }
  });

  it("collapses same-slug version buckets into ONE family with summed usage on both surfaces", async () => {
    installDb(multiVersionFamilyFixtures());
    const ranking = await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 200,
    });

    installDb(multiVersionFamilyFixtures());
    const list = await agentComponentsService.listForOrg(ORG_A, listQuery());

    expect(ranking.total).toBe(1);
    expect(list.total).toBe(1);
    expect(ranking.items).toHaveLength(1);
    expect(list.items).toHaveLength(1);

    expect(ranking.items[0]?.name).toBe("build");
    expect(list.items[0]?.name).toBe("build");
    expect(ranking.items[0]?.invocations).toBe(8);
    expect(list.items[0]?.invocations).toBe(8);
    expect(ranking.items[0]?.sessions).toBe(2);
    expect(list.items[0]?.sessions).toBe(2);

    expect(list.items[0]?.versionCount).toBe(2);
  });

  it("applies the same kind facet to both surfaces", async () => {
    installDb(reportedOrgFixtures());
    const ranking = await rankingService.getRanking({
      organizationId: ORG_A,
      kind: "mcp",
      limit: 200,
    });

    installDb(reportedOrgFixtures());
    const list = await agentComponentsService.listForOrg(
      ORG_A,
      listQuery({ kinds: ["mcp"] })
    );

    expect(ranking.total).toBe(list.total);
    expect(ranking.items).toHaveLength(1);
    expect(ranking.items[0]?.invocations).toBe(3);
    expect(list.items[0]?.invocations).toBe(3);
  });

  it("does not leak a mismatched-FK cross-kind usage row into a ?kind= response", async () => {
    installDb(mismatchedFkKindFixtures());
    const ranking = await rankingService.getRanking({
      organizationId: ORG_A,
      kind: "skill",
      limit: 200,
    });

    installDb(mismatchedFkKindFixtures());
    const list = await agentComponentsService.listForOrg(
      ORG_A,
      listQuery({ kinds: ["skill"] })
    );

    for (const surface of [ranking.items, list.items]) {
      expect(surface).toHaveLength(1);
      expect(surface[0]?.kind).toBe("skill");
      expect(surface[0]?.name).toBe("review");
      expect(surface[0]?.invocations).toBe(4);
    }
    expect(ranking.total).toBe(1);
    expect(list.total).toBe(1);
    expect(
      [...ranking.items, ...list.items].some((item) => item.kind === "command")
    ).toBe(false);
  });

  it("does not leak a mismatched-FK usage row into a ?search= response", async () => {
    installDb(mismatchedFkSearchFixtures());
    const list = await agentComponentsService.listForOrg(
      ORG_A,
      listQuery({ search: "review" })
    );

    expect(list.items).toHaveLength(1);
    expect(list.items[0]?.name).toBe("Review helper");
    expect(list.items[0]?.invocations).toBe(4);
    expect(list.items.some((item) => item.name === "deploy")).toBe(false);
    expect(list.items.some((item) => item.slug.endsWith("deploy"))).toBe(false);
    expect(list.total).toBe(1);
  });
});
