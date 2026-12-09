import { Harness } from "@repo/api/src/types/agent-component";
import { countFacetValues } from "@repo/api/src/utils/agent-component-reduce";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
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
  agentSessionsService: { listByArtifactIds: vi.fn() },
}));

import {
  buildInventoryRow,
  buildServiceDb,
} from "@/__tests__/support/agent-components/service-db-double";
import { agentComponentsService } from "../service";

function usage(agentSessionId: string, harness: string) {
  return {
    agentSessionId,
    invocationCount: 1,
    lastInvokedAt: null,
    harness,
    session: { artifactId: agentSessionId, artifact: { organizationId: "o" } },
  };
}

function component(key: string, harnesses: readonly string[]) {
  return buildInventoryRow({
    id: `ac-${key}`,
    organizationId: "o",
    componentKind: "subagent",
    componentKey: key,
    name: key,
    harness: null,
    sessionUsages: harnesses.map((h, index) => usage(`s-${key}-${index}`, h)),
  });
}

/**
 * ISS-14341: one population with a Claude+Codex row, a Claude+OpenCode row and
 * two single-harness rows. Two multi-harness rows with different sets, so a
 * predicate that matches `both` against every harness cannot pass.
 */
const POPULATION = [
  component("claude-codex", [Harness.Claude, Harness.Codex]),
  component("claude-opencode", [Harness.Claude, Harness.Opencode]),
  component("codex-only", [Harness.Codex]),
  component("claude-only", [Harness.Claude]),
];

function installPopulation() {
  const db = buildServiceDb(
    { agentComponent: { findMany: vi.fn().mockResolvedValue(POPULATION) } },
    []
  );
  mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(db)
  );
  mocks.withDb.tx.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(db)
  );
}

function list(harness?: Harness) {
  return agentComponentsService.listForOrg("o", {
    limit: 50,
    offset: 0,
    ...(harness ? { harness } : {}),
  });
}

describe("ISS-14341: legacy list harness filter matches the harnesses a row ran in", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveGitAuthors.mockResolvedValue(new Map());
    installPopulation();
  });

  it("emits the ran-in set on a multi-harness row and omits it on a single one", async () => {
    const result = await list();
    const byName = new Map(result.items.map((item) => [item.name, item]));
    expect(byName.get("claude-codex")?.harness).toBe(Harness.Both);
    expect(byName.get("claude-codex")?.harnesses).toEqual([
      Harness.Claude,
      Harness.Codex,
    ]);
    expect(byName.get("claude-opencode")?.harnesses).toEqual([
      Harness.Claude,
      Harness.Opencode,
    ]);
    expect(byName.get("codex-only")).not.toHaveProperty("harnesses");
  });

  it.each([
    [Harness.Codex, ["claude-codex", "codex-only"]],
    [Harness.Opencode, ["claude-opencode"]],
    [Harness.Claude, ["claude-codex", "claude-only", "claude-opencode"]],
    [Harness.Both, ["claude-codex", "claude-opencode"]],
  ])("?harness=%s returns %j", async (harness, expected) => {
    const result = await list(harness);
    expect(result.items.map((item) => item.name).sort()).toEqual(expected);
    expect(result.total).toBe(expected.length);
  });

  it("counts the same population page-data's facet counts do", async () => {
    const all = (await list()).items;
    const facets = countFacetValues(all, all, {
      kinds: [],
      collaborators: [],
      sources: [],
      harnesses: [],
      search: "",
    });
    for (const option of facets.harnesses) {
      const filtered = await list(option.id as Harness);
      expect(filtered.total).toBe(option.count);
    }
  });
});
