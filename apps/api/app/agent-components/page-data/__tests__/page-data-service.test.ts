import {
  AGENT_COMPONENT_INVENTORY_CAP,
  type AgentComponent,
  AgentComponentKind,
  AgentComponentSortDir,
  AgentComponentSortKey,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentComponentPageDataQueryParams } from "../validators";

const listForOrg = vi.fn();
let foldLocPerDollar: (
  components: readonly unknown[],
  windowStart: string | undefined
) => {
  locPerDollar: number | null;
  sampleSize: number;
} = () => ({ locPerDollar: null, sampleSize: 0 });

vi.mock("../../service", () => ({
  agentComponentsService: {
    listForOrg: (organizationId: string, query: unknown) =>
      listForOrg(organizationId, query),
    listForOrgWithLocPerDollarFold: async (
      organizationId: string,
      query: unknown
    ) => ({
      ...(await listForOrg(organizationId, query)),
      foldLocPerDollar: (components: readonly unknown[]) =>
        foldLocPerDollar(
          components,
          (query as { startDate?: string }).startDate
        ),
    }),
  },
}));

const ORG_ID = "org-1";
const CURRENT_START = "2026-06-01T00:00:00.000Z";
const PREV_START = "2026-04-01T00:00:00.000Z";
const PREV_END = "2026-06-01T00:00:00.000Z";

const IDLE_AUTHOR = "Zoe";

const PAGED_POPULATION_SIZE = AGENT_COMPONENT_INVENTORY_CAP + 7;

const PARTIAL_POPULATION_FAILURE = /partial_population: read 1 of a reported 9/;

function component(overrides: Partial<AgentComponent>): AgentComponent {
  return {
    id: overrides.id ?? "id",
    slug: overrides.slug ?? "subagent::id",
    name: overrides.name ?? "Component",
    kind: overrides.kind ?? AgentComponentKind.Subagent,
    sourceType: SourceType.Repo,
    source: "repo-a",
    harness: Harness.Claude,
    invocations: 10,
    sessions: 2,
    locPerDollar: 1,
    trend: [],
    collaborators: ["Ada"],
    computeTargetIds: [],
    firstSeenAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-06-01T00:00:00.000Z",
    ...overrides,
  };
}

const CURRENT_ROWS: AgentComponent[] = [
  component({ id: "a", slug: "subagent::a", name: "Alpha" }),
  component({ id: "b", slug: "subagent::b", name: "Bravo" }),
  component({ id: "c", slug: "subagent::c", name: "Charlie" }),
];
const UNWINDOWED_ROWS: AgentComponent[] = [
  ...CURRENT_ROWS,
  component({
    id: "z",
    slug: "subagent::z",
    name: "Zulu",
    collaborators: [IDLE_AUTHOR],
  }),
];
const PRIOR_ROWS: AgentComponent[] = [
  component({ id: "p", slug: "subagent::p", name: "Papa", invocations: 40 }),
];

function installPopulations(): void {
  listForOrg.mockImplementation(
    (
      _organizationId: string,
      query: { startDate?: string; endDate?: string; limit?: number }
    ) => {
      const population = windowPopulation(query);
      const items = population.slice(0, query.limit ?? population.length);
      return Promise.resolve({ items, total: items.length, hasMore: false });
    }
  );
}

function windowPopulation(query: {
  startDate?: string;
  endDate?: string;
}): AgentComponent[] {
  if (query.endDate) {
    return PRIOR_ROWS;
  }
  return query.startDate ? CURRENT_ROWS : UNWINDOWED_ROWS;
}

function query(
  overrides: Partial<AgentComponentPageDataQueryParams> = {}
): AgentComponentPageDataQueryParams {
  return {
    kinds: [],
    collaborators: [],
    sources: [],
    harnesses: [],
    search: "",
    sortBy: AgentComponentSortKey.Name,
    sortDir: AgentComponentSortDir.Asc,
    page: 0,
    pageSize: 2,
    honestSource: false,
    dedupePluginRollups: false,
    unwindowedFacetUniverse: true,
    ...overrides,
  } as AgentComponentPageDataQueryParams;
}

async function getPageData(
  overrides: Partial<AgentComponentPageDataQueryParams> = {}
) {
  const { agentComponentPageDataService } = await import("../service");
  return agentComponentPageDataService.getPageDataForOrg(
    ORG_ID,
    query(overrides)
  );
}

beforeEach(() => {
  listForOrg.mockReset();
  foldLocPerDollar = () => ({ locPerDollar: null, sampleSize: 0 });
  installPopulations();
});

describe("agentComponentPageDataService (ISS-6822)", () => {
  it("returns only the requested page of the current window, with the full matched total", async () => {
    const result = await getPageData({ startDate: CURRENT_START, pageSize: 2 });

    expect(result.items.map((row) => row.name)).toEqual(["Alpha", "Bravo"]);
    expect(result.filteredTotal).toBe(3);
    expect(result.totalPages).toBe(2);
    expect(result.current.components).toBe(3);
  });

  it("clamps a page past the end to the last page instead of returning nothing", async () => {
    const result = await getPageData({
      startDate: CURRENT_START,
      pageSize: 2,
      page: 99,
    });

    expect(result.page).toBe(1);
    expect(result.items.map((row) => row.name)).toEqual(["Charlie"]);
  });

  it("builds the facet universe from the UNWINDOWED inventory, so an idle author keeps a zero-count option", async () => {
    const result = await getPageData({ startDate: CURRENT_START });

    const zoe = result.facets.collaborators.find(
      (option) => option.id === IDLE_AUTHOR
    );
    expect(zoe).toBeDefined();
    expect(zoe?.count).toBe(0);
    expect(
      result.facets.collaborators.find((option) => option.id === "Ada")?.count
    ).toBe(3);
  });

  it("withholds the unwindowed universe when the caller does not ask for it (ISS-6888)", async () => {
    const result = await getPageData({
      startDate: CURRENT_START,
      unwindowedFacetUniverse: false,
    });

    expect(
      result.facets.collaborators.find((option) => option.id === IDLE_AUTHOR)
    ).toBeUndefined();
    expect(
      result.facets.collaborators.find((option) => option.id === "Ada")?.count
    ).toBe(3);
  });

  it("uses the current population as its own facet universe when no window is selected", async () => {
    const result = await getPageData({});

    expect(result.filteredTotal).toBe(UNWINDOWED_ROWS.length);
    expect(
      result.facets.collaborators.find((option) => option.id === IDLE_AUTHOR)
        ?.count
    ).toBe(1);
  });

  it("reduces a prior-window aggregate only when both bounds are supplied", async () => {
    const withPrior = await getPageData({
      startDate: CURRENT_START,
      prevStart: PREV_START,
      prevEnd: PREV_END,
    });

    expect(withPrior.previous?.components).toBe(1);
    expect(withPrior.previous?.invocations).toBe(40);
  });

  it("OMITS the prior aggregate — never a zeroed one — when there is no prior window", async () => {
    const withoutPrior = await getPageData({ startDate: CURRENT_START });

    expect("previous" in withoutPrior).toBe(false);
    expect(withoutPrior.previous).toBeUndefined();
  });

  it("still reads the WHOLE capped inventory per window, not a page-sized slice", async () => {
    const many = Array.from({ length: 12 }, (_unused, index) =>
      component({
        id: `many-${index}`,
        slug: `subagent::many-${index}`,
        name: `Row ${String(index).padStart(2, "0")}`,
      })
    );
    listForOrg.mockImplementation(
      (_organizationId: string, q: { limit?: number }) =>
        Promise.resolve({
          items: many.slice(0, q.limit ?? many.length),
          total: many.length,
          hasMore: false,
        })
    );

    const result = await getPageData({ pageSize: 2 });

    expect(result.items).toHaveLength(2);
    expect(result.filteredTotal).toBe(many.length);
    expect(result.current.components).toBe(many.length);
  });

  it("applies the Source-provenance gate the caller asked for", async () => {
    const echoed = component({
      id: "echo",
      slug: "skill::python",
      name: "Python Skill",
      kind: AgentComponentKind.Skill,
      source: "skill::python",
      honestSource: {
        hasProvenance: true,
        source: "user",
        sourceType: SourceType.Local,
      },
    });
    listForOrg.mockResolvedValue({ items: [echoed], total: 1, hasMore: false });

    const legacy = await getPageData({ honestSource: false });
    const honest = await getPageData({ honestSource: true });

    expect(legacy.facets.sources.map((option) => option.id)).toEqual([
      "skill::python",
    ]);
    expect(honest.facets.sources.map((option) => option.id)).toEqual(["user"]);
    const selected = await getPageData({
      honestSource: true,
      sources: ["user"],
    });
    expect(selected.filteredTotal).toBe(1);
  });

  it("reduces over EVERY page of a population larger than one page (ISS-6891)", async () => {
    const population = Array.from({ length: PAGED_POPULATION_SIZE }, (_u, i) =>
      component({ id: `p-${i}`, slug: `subagent::p-${i}`, name: `P${i}` })
    );
    listForOrg.mockImplementation(
      (_organizationId: string, q: { limit?: number; offset?: number }) => {
        const offset = q.offset ?? 0;
        const items = population.slice(offset, offset + (q.limit ?? 0));
        return Promise.resolve({
          items,
          total: population.length,
          hasMore: offset + items.length < population.length,
        });
      }
    );

    const result = await getPageData({ pageSize: 2 });

    expect(result.filteredTotal).toBe(PAGED_POPULATION_SIZE);
    expect(listForOrg).toHaveBeenCalledTimes(1);
    expect(listForOrg.mock.calls[0]?.[1]).toMatchObject({
      limit: Number.MAX_SAFE_INTEGER,
      offset: 0,
    });
  });

  it("#6483: FAILS rather than reducing a population it could not exhaust", async () => {
    listForOrg.mockResolvedValue({
      items: [component({ id: "only", slug: "subagent::only" })],
      total: 9,
      hasMore: false,
    });

    await expect(getPageData({})).rejects.toThrow(PARTIAL_POPULATION_FAILURE);
  });

  it("applies the Invocations de-duplication gate the caller asked for", async () => {
    const plugin = component({
      id: "plug",
      slug: "plugin::pack-1",
      name: "Pack One",
      kind: AgentComponentKind.Plugin,
      invocations: 60,
      packIds: ["pack-1"],
    });
    const child = component({
      id: "child",
      slug: "skill::child",
      name: "Child Skill",
      kind: AgentComponentKind.Skill,
      invocations: 60,
      packIds: ["pack-1"],
    });
    listForOrg.mockResolvedValue({
      items: [plugin, child],
      total: 2,
      hasMore: false,
    });

    const flat = await getPageData({ dedupePluginRollups: false });
    const deduped = await getPageData({ dedupePluginRollups: true });

    expect(flat.current.invocations).toBe(120);
    expect(deduped.current.invocations).toBe(60);
  });
});

describe("LOC/$ comes from the current window's fold (ISS-6409)", () => {
  it("carries the fold's figure and sample onto the current aggregate", async () => {
    foldLocPerDollar = () => ({ locPerDollar: 30.26, sampleSize: 2 });

    const result = await getPageData({ startDate: CURRENT_START });

    expect(result.current.locPerDollar).toBeCloseTo(30.26, 2);
    expect(result.current.locPerDollarSampleSize).toBe(2);
  });

  it("folds the FILTERED rows, not the whole inventory", async () => {
    const foldedNames: string[][] = [];
    foldLocPerDollar = (components) => {
      foldedNames.push(
        (components as { name: string }[]).map((row) => row.name)
      );
      return { locPerDollar: 1, sampleSize: components.length };
    };

    await getPageData({ startDate: CURRENT_START, search: "Alpha" });

    expect(foldedNames.length).toBeGreaterThan(0);
    for (const names of foldedNames) {
      expect(names).not.toContain("Bravo");
    }
  });

  it("folds the preceding window with ITS OWN sessions, not the current window's", async () => {
    foldLocPerDollar = (_components, windowStart) =>
      windowStart === PREV_START
        ? { locPerDollar: 10, sampleSize: 1 }
        : { locPerDollar: 40, sampleSize: 2 };

    const result = await getPageData({
      startDate: CURRENT_START,
      prevStart: PREV_START,
      prevEnd: PREV_END,
    });

    expect(result.current.locPerDollar).toBe(40);
    expect(result.previous?.locPerDollar).toBe(10);
    expect(result.previous?.locPerDollar).not.toBe(result.current.locPerDollar);
  });

  it("reports the metric unavailable, never zero, when the fold has none", async () => {
    foldLocPerDollar = () => ({ locPerDollar: null, sampleSize: 0 });

    const result = await getPageData({ startDate: CURRENT_START });

    expect(result.current.locPerDollar).toBeNull();
    expect(result.current.locPerDollar).not.toBe(0);
  });
});
