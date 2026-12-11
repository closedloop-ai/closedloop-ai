import {
  AGENT_COMPONENT_INVENTORY_CAP,
  type AgentComponent,
  AgentComponentKind,
  AgentComponentSortDir,
  AgentComponentSortKey,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import type { AgentComponentPageDataRequest } from "@repo/api/src/utils/agent-component-page-data";
import { beforeEach, expect, test, vi } from "vitest";

const listAgentComponentsLocal = vi.fn();

vi.mock("../src/main/dashboard/shared-agent-components-api.js", () => ({
  listAgentComponentsLocalWithLocPerDollarFold: (...args: unknown[]) =>
    listAgentComponentsLocal(...args),
}));

const {
  agentComponentsPageDataLocal,
  AGENT_COMPONENTS_PAGE_DATA_PARTIAL_POPULATION_CODE,
} = await import("../src/main/dashboard/agent-components-page-data-local.js");

const POPULATION_SIZE = AGENT_COMPONENT_INVENTORY_CAP + 11;

const READ_PAGE_SIZE = Number.MAX_SAFE_INTEGER;

beforeEach(() => {
  vi.clearAllMocks();
});

test("ISS-6891: the desktop page-data read reduces over EVERY page, not the first", async () => {
  installPagingReader(POPULATION_SIZE);

  const result = await agentComponentsPageDataLocal(
    {} as never,
    request(),
    null
  );

  expect(result.filteredTotal).toBe(POPULATION_SIZE);
  expect(result.current.components).toBe(POPULATION_SIZE);
  expect(listAgentComponentsLocal).toHaveBeenCalledTimes(1);
  expect(listAgentComponentsLocal.mock.calls[0]?.[1]).toMatchObject({
    limit: READ_PAGE_SIZE,
    offset: 0,
  });
  expect(result.current.locPerDollarSampleSize).toBe(POPULATION_SIZE);
});

test("#6483: the desktop page-data read FAILS rather than reducing a partial inventory", async () => {
  listAgentComponentsLocal.mockResolvedValue({
    items: [component("c-1")],
    total: 9,
    hasMore: false,
  });

  await expect(
    agentComponentsPageDataLocal({} as never, request(), null)
  ).rejects.toThrow(AGENT_COMPONENTS_PAGE_DATA_PARTIAL_POPULATION_CODE);
});

test("ISS-6891: a single-page local inventory still reads once", async () => {
  installPagingReader(3);

  const result = await agentComponentsPageDataLocal(
    {} as never,
    request(),
    null
  );

  expect(result.filteredTotal).toBe(3);
  expect(listAgentComponentsLocal).toHaveBeenCalledTimes(1);
});

function request(): AgentComponentPageDataRequest {
  return {
    filters: {
      kinds: [],
      collaborators: [],
      sources: [],
      harnesses: [],
      search: "",
    },
    sortBy: AgentComponentSortKey.Name,
    sortDir: AgentComponentSortDir.Asc,
    page: 0,
    pageSize: 3,
    honestSource: false,
    dedupePluginRollups: false,
  };
}

function installPagingReader(size: number): void {
  const population = Array.from({ length: size }, (_unused, index) =>
    component(`c-${String(index).padStart(5, "0")}`)
  );
  listAgentComponentsLocal.mockImplementation(
    (_prisma: unknown, filters: { limit?: number; offset?: number }) => {
      const offset = filters.offset ?? 0;
      const items = population.slice(offset, offset + (filters.limit ?? 0));
      return Promise.resolve({
        items,
        total: population.length,
        hasMore: offset + items.length < population.length,
        foldLocPerDollar: () => ({
          locPerDollar: null,
          sampleSize: items.length,
        }),
      });
    }
  );
}

function component(id: string): AgentComponent {
  return {
    id,
    slug: `skill::${id}`,
    name: id,
    kind: AgentComponentKind.Skill,
    sourceType: SourceType.Repo,
    source: "acme/repo",
    harness: Harness.Claude,
    invocations: 1,
    sessions: 1,
    locPerDollar: null,
    trend: [],
    collaborators: [],
    computeTargetIds: [],
    firstSeenAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-06-01T00:00:00.000Z",
  };
}
